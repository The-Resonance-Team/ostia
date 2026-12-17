import type {
  VercelAccountSummary,
  VercelConnectRequest,
  VercelConnectionReport,
  VercelScope,
  VercelVerification,
} from '@ostia/contracts';
import { summarizeVercelAccount, type VercelAccountDocument } from './account';
import {
  VercelApiError,
  VercelConnectionError,
  isVercelAmbiguousFailure,
  isVercelPermissionRejection,
} from './errors';
import { VERCEL_API_BASE, vercelJson, vercelScopeQuery, type VercelFetch } from './http';
import { readVercelScope, readVercelToken } from './scope';

export type VercelConnectionOptions = {
  readonly now?: () => Date;
  readonly fetch?: VercelFetch;
  readonly timeoutMs?: number;
};

/** One connect result: the new document plus its summary. */
export type VercelConnectionResult = {
  readonly document: VercelAccountDocument;
  readonly status: VercelAccountSummary;
};

type VercelDeploymentsPage = {
  readonly deployments?: readonly { readonly uid: string }[];
  readonly pagination?: { readonly next?: number | null };
};

/**
 * The Vercel connection layer.
 *
 * One access token per Account plus an optional team/project scope. The token
 * is stored in the Account document and never echoed; verify is a bounded
 * deployment read that separates a rejected token from an ambiguous failure.
 * The service owns no storage.
 */
export class VercelConnectionService {
  private readonly now: () => Date;
  private readonly fetchImpl: VercelFetch;
  private readonly timeoutMs: number;

  constructor(options: VercelConnectionOptions = {}) {
    this.now = options.now ?? (() => new Date());
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  /** One Account's summary; never the access token. */
  status(document: VercelAccountDocument): VercelAccountSummary {
    return summarizeVercelAccount(document);
  }

  /** The connection state across Accounts. */
  report(documents: readonly VercelAccountDocument[]): VercelConnectionReport {
    return {
      configured: documents.length > 0,
      accounts: documents.map((document) => this.status(document)),
      checkedAt: this.now().toISOString(),
    };
  }

  /** Connect or update one Account; the scope is optional. */
  connect(
    existing: VercelAccountDocument | undefined,
    request: VercelConnectRequest,
  ): VercelConnectionResult {
    if (typeof request.account !== 'string' || request.account.trim() === '')
      throw new VercelConnectionError('Enter an account label.');
    if (['default', '__meta', '__proto__'].includes(request.account))
      throw new VercelConnectionError('Choose another account label.');
    const document: VercelAccountDocument = {
      account: request.account,
      token: readVercelToken(request.vercelToken),
      scope: request.scope === undefined ? (existing?.scope ?? {}) : readVercelScope(request.scope),
    };
    return { document, status: this.status(document) };
  }

  /** Narrow an Account's reads to one team or project. */
  setScope(document: VercelAccountDocument, scope: VercelScope): VercelConnectionResult {
    const next: VercelAccountDocument = { ...document, scope: readVercelScope(scope) };
    return { document: next, status: this.status(next) };
  }

  /**
   * A bounded read proving the token works and the scope is visible.
   *
   * A 401/403 (or a 404 for a scoped project) is a rejection; a rate limit,
   * timeout or upstream fault is unavailable, never a rejection.
   */
  async verify(document: VercelAccountDocument): Promise<VercelVerification> {
    const checkedAt = this.now().toISOString();
    const url = new URL(`${VERCEL_API_BASE}/v7/deployments`);
    url.searchParams.set('limit', '1');
    for (const [key, value] of Object.entries(vercelScopeQuery(document.scope)))
      url.searchParams.set(key, value);
    try {
      await vercelJson<VercelDeploymentsPage>({
        fetchImpl: this.fetchImpl,
        token: document.token,
        url: url.toString(),
        operation: 'Vercel deployment list',
        timeoutMs: this.timeoutMs,
      });
      return {
        state: 'verified',
        message:
          document.scope.teamId === undefined
            ? 'Vercel accepted the token for its own user scope.'
            : `Vercel accepted the token for team ${document.scope.teamId}.`,
        checkedAt,
      };
    } catch (error) {
      if (
        isVercelPermissionRejection(error) ||
        (error instanceof VercelApiError &&
          error.status === 404 &&
          document.scope.projectId !== undefined)
      )
        return {
          state: 'rejected',
          message: error instanceof Error ? error.message : 'Vercel rejected the token.',
          checkedAt,
        };
      if (isVercelAmbiguousFailure(error))
        return {
          state: 'unavailable',
          message: error instanceof Error ? error.message : 'Vercel could not be checked.',
          checkedAt,
        };
      throw error;
    }
  }
}
