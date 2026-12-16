import { inventoryMetadata } from '../inventory-metadata';
import type { AccountName, CredentialAdapter } from '../../credentials/credentials';
import type {
  CapabilityAdapter,
  InventoryReport,
  InventoryResource,
} from '../../providers/capability-adapter';
import { requireCredentials } from '../credentials';
import { jsonResult, ProviderHttpError, type FetchLike } from '../http';

/** The GitHub REST API root (Bearer token). */
export const GITHUB_API_BASE = 'https://api.github.com';

/** The REST API version the requests pin. */
const API_VERSION = '2026-03-10';

/** The page size the repository and workflow lists request (the maximum). */
const PER_PAGE = 100;

/** One repository as `GET /user/repos` returns it, trimmed to what the adapter reads. */
type GithubRepository = {
  readonly full_name: string;
  readonly private?: boolean;
  /** True when the token's owner has admin rights; false or absent otherwise. */
  readonly permissions?: { readonly admin?: boolean };
};

/** One Actions workflow as `GET /repos/{owner}/{repo}/actions/workflows` returns it. */
type GithubWorkflow = {
  readonly id: number;
  readonly name?: string;
  readonly path?: string;
  readonly state?: string;
  readonly html_url?: string;
};

/** One page of the workflow list: a total plus the page's workflows. */
type GithubWorkflowPage = {
  readonly total_count?: number;
  readonly workflows?: readonly GithubWorkflow[];
};

export type GithubActionsOptions = {
  /** Yields the Credential fields; throws when a Capability is unconfigured. */
  readonly credentials: Pick<CredentialAdapter, 'get'>;
  /** Injectable for tests; defaults to the global fetch. */
  readonly fetch?: FetchLike;
};

/**
 * The GitHub Actions workflows of the repositories a token can reach
 * (Capability `compute`).
 *
 * Credentials: `githubToken`.
 * Endpoints: `GET /user/repos` against `https://api.github.com` with a Bearer
 * token, paged by `per_page=100`; then `GET /repos/{owner}/{repo}/actions/workflows`
 * with `per_page=100`, paged while `total_count` is not reached. Only
 * repositories the token can administer are read, since listing workflows
 * needs Actions read access and everyone else would answer 403.
 * Headroom is `'unknown'`: the included Actions minutes and the plan's
 * allowance live in billing settings, not in this list.
 * https://docs.github.com/en/rest/repos/repos#list-repositories-for-the-authenticated-user
 * https://docs.github.com/en/rest/actions/workflows#list-repository-workflows
 */
export class GithubActionsComputeAdapter implements CapabilityAdapter {
  readonly provider = 'github' as const;
  readonly capability = 'compute' as const;

  private readonly credentials: Pick<CredentialAdapter, 'get'>;
  private readonly fetchImpl: FetchLike;

  constructor({ credentials, fetch: fetchImpl }: GithubActionsOptions) {
    this.credentials = credentials;
    this.fetchImpl = fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  }

  private async get<T>(
    url: string,
    token: string,
    operation: string,
    signal?: AbortSignal,
  ): Promise<T> {
    const response = await this.fetchImpl(url, {
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
        'x-github-api-version': API_VERSION,
      },
      signal,
    });
    return jsonResult<T>(response, operation);
  }

  async verifyAccess(account: AccountName): Promise<void> {
    const { githubToken } = requireCredentials(
      this.credentials.get(this.capability, account),
      this.provider,
      this.capability,
      ['githubToken'],
    );
    const deadline = AbortSignal.timeout(10_000);
    const repositories = await this.get<readonly GithubRepository[]>(
      `${GITHUB_API_BASE}/user/repos?per_page=${PER_PAGE}&sort=pushed`,
      githubToken,
      'GitHub repository list',
      deadline,
    );
    const privateRepos = repositories.filter((repository) => repository.private);
    const candidates = (privateRepos.length ? privateRepos : repositories).slice(0, 4);
    if (!candidates.length)
      throw new Error('No GitHub repository is available to check Actions access');
    try {
      await Promise.any(
        candidates.map((repository) =>
          this.get<GithubWorkflowPage>(
            `${GITHUB_API_BASE}/repos/${repository.full_name}/actions/workflows?per_page=1`,
            githubToken,
            'GitHub Actions workflow read',
            deadline,
          ),
        ),
      );
    } catch (error) {
      if (error instanceof AggregateError) {
        const failures: unknown[] = error.errors;
        const auth = failures.find(
          (failure) => failure instanceof ProviderHttpError && failure.status === 401,
        );
        if (auth) throw auth;
        if (
          failures.every(
            (failure) =>
              failure instanceof ProviderHttpError && [403, 404].includes(failure.status),
          )
        )
          throw new ProviderHttpError(
            'GitHub denied Actions read access for the repositories checked.',
            403,
          );
      }
      throw error;
    }
  }

  async inventory(account?: AccountName): Promise<InventoryReport> {
    const { githubToken } = requireCredentials(
      this.credentials.get(this.capability, account),
      this.provider,
      this.capability,
      ['githubToken'],
    );

    const repositories: string[] = [];
    for (let page = 1; ; page += 1) {
      const url = new URL(`${GITHUB_API_BASE}/user/repos`);
      url.searchParams.set('per_page', String(PER_PAGE));
      url.searchParams.set('page', String(page));
      const repos = await this.get<readonly GithubRepository[]>(
        url.toString(),
        githubToken,
        'GitHub repository list',
      );
      repositories.push(
        ...repos.filter((repo) => repo.permissions?.admin === true).map((repo) => repo.full_name),
      );
      if (repos.length < PER_PAGE) break;
    }

    const resources: InventoryResource[] = [];
    for (const fullName of repositories) {
      for (let page = 1; ; page += 1) {
        const url = new URL(`${GITHUB_API_BASE}/repos/${fullName}/actions/workflows`);
        url.searchParams.set('per_page', String(PER_PAGE));
        url.searchParams.set('page', String(page));
        const answer = await this.get<GithubWorkflowPage>(
          url.toString(),
          githubToken,
          `GitHub Actions workflow list for ${fullName}`,
        );
        const workflows = answer.workflows ?? [];
        resources.push(
          ...workflows.map((workflow) => ({
            id: `${fullName}:${workflow.id}`,
            kind: 'github-workflow',
            name: workflow.name ?? workflow.path ?? String(workflow.id),
            ...(workflow.html_url ? { consoleUrl: workflow.html_url } : {}),
            ...inventoryMetadata({
              Repository: fullName,
              Status: workflow.state,
              Path: workflow.path,
            }),
          })),
        );
        if (workflows.length === 0 || page * PER_PAGE >= (answer.total_count ?? 0)) break;
      }
    }

    return { resources, headroom: 'unknown' };
  }
}
