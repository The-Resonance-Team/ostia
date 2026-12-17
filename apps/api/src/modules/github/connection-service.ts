import type {
  GithubAccountSummary,
  GithubConnectRequest,
  GithubConnectionReport,
  GithubScope,
  GithubVerification,
} from '@ostia/contracts';
import { summarizeGithubAccount, type GithubAccountDocument } from './account';
import {
  GithubApiError,
  GithubConnectionError,
  isGithubAmbiguousFailure,
  isGithubPermissionRejection,
} from './errors';
import { GITHUB_API_BASE, githubJson, type GithubFetch } from './http';
import { inGithubScope, readGithubScope, readGithubToken } from './scope';

export type GithubConnectionOptions = {
  readonly now?: () => Date;
  readonly fetch?: GithubFetch;
  readonly timeoutMs?: number;
};

/** One connect result: the new document plus its summary. */
export type GithubConnectionResult = {
  readonly document: GithubAccountDocument;
  readonly status: GithubAccountSummary;
};

type GithubRepository = {
  readonly full_name: string;
  readonly private?: boolean;
  readonly permissions?: { readonly admin?: boolean };
};

type GithubWorkflowPage = {
  readonly total_count?: number;
  readonly workflows?: readonly { readonly id: number }[];
};

/** The repositories a scope narrows the token's list to. */
function inScope(repositories: readonly GithubRepository[], scope: GithubScope) {
  return repositories.filter((repository) => inGithubScope(repository.full_name, scope));
}

/**
 * The GitHub connection layer.
 *
 * One token per Account plus an optional organization/repository scope. The
 * token is stored in the Account document and never echoed; verify proves the
 * token can list repositories and read Actions workflows, separating a
 * rejected token from an ambiguous failure.
 */
export class GithubConnectionService {
  private readonly now: () => Date;
  private readonly fetchImpl: GithubFetch;
  private readonly timeoutMs: number;

  constructor(options: GithubConnectionOptions = {}) {
    this.now = options.now ?? (() => new Date());
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  /** One Account's summary; never the token. */
  status(document: GithubAccountDocument): GithubAccountSummary {
    return summarizeGithubAccount(document);
  }

  /** The connection state across Accounts. */
  report(documents: readonly GithubAccountDocument[]): GithubConnectionReport {
    return {
      configured: documents.length > 0,
      accounts: documents.map((document) => this.status(document)),
      checkedAt: this.now().toISOString(),
    };
  }

  /** Connect or update one Account; the scope is optional. */
  connect(
    existing: GithubAccountDocument | undefined,
    request: GithubConnectRequest,
  ): GithubConnectionResult {
    if (typeof request.account !== 'string' || request.account.trim() === '')
      throw new GithubConnectionError('Enter an account label.');
    if (['default', '__meta', '__proto__'].includes(request.account))
      throw new GithubConnectionError('Choose another account label.');
    const document: GithubAccountDocument = {
      account: request.account,
      token: readGithubToken(request.githubToken),
      scope: request.scope === undefined ? (existing?.scope ?? {}) : readGithubScope(request.scope),
    };
    return { document, status: this.status(document) };
  }

  /** Narrow an Account's reads to one organization or repository. */
  setScope(document: GithubAccountDocument, scope: GithubScope): GithubConnectionResult {
    const next: GithubAccountDocument = { ...document, scope: readGithubScope(scope) };
    return { document: next, status: this.status(next) };
  }

  /**
   * A bounded read proving the token works and Actions access is granted.
   *
   * The token lists repositories, then the workflows of at most four of them
   * (private ones first). A 401 is a rejection; a 403/404 on every candidate
   * means Actions read was denied, which is also a rejection. A rate limit,
   * timeout or upstream fault is unavailable, never a rejection.
   */
  async verify(document: GithubAccountDocument): Promise<GithubVerification> {
    const checkedAt = this.now().toISOString();
    const base = { fetchImpl: this.fetchImpl, token: document.token, timeoutMs: this.timeoutMs };
    try {
      const { value: repositories } = await githubJson<readonly GithubRepository[]>({
        ...base,
        url: `${GITHUB_API_BASE}/user/repos?per_page=100&sort=pushed`,
        operation: 'GitHub repository list',
      });
      const scoped = inScope(repositories, document.scope);
      const privateRepos = scoped.filter((repository) => repository.private);
      const candidates = (privateRepos.length ? privateRepos : scoped).slice(0, 4);
      if (candidates.length === 0)
        return {
          state: 'rejected',
          message: 'The token sees no repository in the configured scope.',
          checkedAt,
        };
      try {
        await Promise.any(
          candidates.map((repository) =>
            githubJson<GithubWorkflowPage>({
              ...base,
              url: `${GITHUB_API_BASE}/repos/${repository.full_name}/actions/workflows?per_page=1`,
              operation: 'GitHub Actions workflow read',
            }),
          ),
        );
      } catch (error) {
        if (error instanceof AggregateError) {
          const failures: unknown[] = error.errors;
          const auth = failures.find(
            (failure) => failure instanceof GithubApiError && failure.kind === 'unauthorized',
          );
          if (auth) throw auth;
          // A rate limit, timeout or upstream fault stays ambiguous even when
          // another candidate answered 403/404: never call it a rejection.
          const ambiguous = failures.find(
            (failure) =>
              failure instanceof GithubApiError &&
              !(failure.status !== undefined && [403, 404].includes(failure.status)),
          );
          if (ambiguous) throw ambiguous;
          if (
            failures.every(
              (failure) =>
                failure instanceof GithubApiError &&
                failure.status !== undefined &&
                [403, 404].includes(failure.status),
            )
          )
            throw new GithubApiError(
              'forbidden',
              'GitHub denied Actions read access for the repositories checked.',
              { status: 403 },
            );
        }
        throw error;
      }
      return {
        state: 'verified',
        message: `GitHub accepted the token and Actions read access for ${candidates.length} repository(ies).`,
        checkedAt,
      };
    } catch (error) {
      if (isGithubPermissionRejection(error))
        return {
          state: 'rejected',
          message: error instanceof Error ? error.message : 'GitHub rejected the token.',
          checkedAt,
        };
      if (isGithubAmbiguousFailure(error))
        return {
          state: 'unavailable',
          message: error instanceof Error ? error.message : 'GitHub could not be checked.',
          checkedAt,
        };
      throw error;
    }
  }
}
