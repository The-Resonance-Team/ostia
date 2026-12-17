import { Injectable } from '@nestjs/common';
import type {
  GithubInventoryReport,
  GithubInventoryResource,
  GithubService,
  GithubServiceState,
  InventoryMetadata,
} from '@ostia/contracts';
import type { GithubAccountDocument } from '../account';
import { githubFailureMessage } from '../errors';
import { GITHUB_API_BASE, githubJson, type GithubFetch } from '../http';
import { inGithubScope } from '../scope';

export type GithubInventoryOptions = {
  readonly fetch?: GithubFetch;
  readonly timeoutMs?: number;
};

/** One repository as `GET /user/repos` returns it, trimmed to what is read. */
type GithubRepository = {
  readonly full_name: string;
  readonly permissions?: { readonly admin?: boolean };
};

/** One Actions workflow as the workflow list returns it. */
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

/** The page size the repository and workflow lists request (the maximum). */
const PER_PAGE = 100;

const SERVICES: readonly GithubService[] = ['actions'];

/**
 * GitHub Actions workflow inventory for one Account.
 *
 * Repositories page until a short page; only ones the token can administer are
 * read, because listing workflows needs Actions read access and everyone else
 * answers 403. Workflows page while `total_count` is not reached; a failed
 * repository keeps the other repositories and marks the report partial, and
 * nothing succeeding is an error instead of an empty success. The optional
 * scope filters by organization or repository.
 */
@Injectable()
export class GithubInventoryService {
  private readonly fetchImpl: GithubFetch;
  private readonly timeoutMs: number;

  constructor(options: GithubInventoryOptions = {}) {
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  async inventory(
    document: GithubAccountDocument,
    service?: GithubService,
  ): Promise<GithubInventoryReport> {
    const requested = service === undefined ? SERVICES : [service];
    const resources: GithubInventoryResource[] = [];
    const states: GithubServiceState[] = [];
    const warnings: string[] = [];
    let pages = 0;
    if (requested.includes('actions')) {
      const read = await this.actions(document);
      resources.push(...read.resources);
      warnings.push(...read.warnings);
      pages = read.pages;
      states.push({
        service: 'actions',
        state: read.partial ? 'partial' : 'ok',
        ...(read.warnings[0] === undefined ? {} : { message: read.warnings[0] }),
      });
    }
    return {
      account: document.account,
      services: states,
      resources,
      partial: warnings.length > 0,
      warnings,
      pages,
    };
  }

  private async actions(document: GithubAccountDocument): Promise<{
    resources: GithubInventoryResource[];
    warnings: string[];
    pages: number;
    partial: boolean;
  }> {
    const base = {
      fetchImpl: this.fetchImpl,
      token: document.token,
      timeoutMs: this.timeoutMs,
    };
    const repositories: string[] = [];
    let pages = 0;
    for (let page = 1; ; page += 1) {
      const url = new URL(`${GITHUB_API_BASE}/user/repos`);
      url.searchParams.set('per_page', String(PER_PAGE));
      url.searchParams.set('page', String(page));
      const { value: repos } = await githubJson<readonly GithubRepository[]>({
        ...base,
        url: url.toString(),
        operation: 'GitHub repository list',
      });
      pages += 1;
      repositories.push(
        ...repos
          .filter((repo) => inGithubScope(repo.full_name, document.scope))
          .filter((repo) => repo.permissions?.admin === true)
          .map((repo) => repo.full_name),
      );
      if (repos.length < PER_PAGE) break;
    }

    const resources: GithubInventoryResource[] = [];
    const warnings: string[] = [];
    const seen = new Set<string>();
    let succeeded = 0;
    const failures: unknown[] = [];
    for (const fullName of repositories) {
      try {
        for (let page = 1; ; page += 1) {
          const url = new URL(`${GITHUB_API_BASE}/repos/${fullName}/actions/workflows`);
          url.searchParams.set('per_page', String(PER_PAGE));
          url.searchParams.set('page', String(page));
          const { value: answer } = await githubJson<GithubWorkflowPage>({
            ...base,
            url: url.toString(),
            operation: `GitHub Actions workflow list for ${fullName}`,
          });
          pages += 1;
          const workflows = answer.workflows ?? [];
          for (const workflow of workflows) {
            const id = `${fullName}:${workflow.id}`;
            if (seen.has(id)) continue;
            seen.add(id);
            resources.push({
              id,
              service: 'actions',
              kind: 'github-workflow',
              name: workflow.name ?? workflow.path ?? String(workflow.id),
              ...(workflow.html_url ? { consoleUrl: workflow.html_url } : {}),
              metadata: metadata({
                Repository: fullName,
                Status: workflow.state,
                Path: workflow.path,
              }),
            });
          }
          if (workflows.length === 0 || page * PER_PAGE >= (answer.total_count ?? 0)) break;
        }
        succeeded += 1;
      } catch (error) {
        failures.push(error);
        warnings.push(
          `GitHub did not return the workflows of ${fullName}: ${githubFailureMessage(error)}`,
        );
      }
    }
    if (succeeded === 0 && failures.length > 0) throw failures[0];
    return { resources, warnings, pages, partial: warnings.length > 0 };
  }
}

function metadata(entries: Record<string, unknown>): Record<string, InventoryMetadata> {
  const result: Record<string, InventoryMetadata> = {};
  for (const [key, value] of Object.entries(entries)) {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
      result[key] = value;
  }
  return result;
}
