import type {
  NeonAccountSummary,
  NeonConnectRequest,
  NeonConnectionReport,
  NeonScope,
  NeonVerification,
} from '@ostia/contracts';
import { summarizeNeonAccount, type NeonAccountDocument } from './account';
import {
  NeonApiError,
  NeonConnectionError,
  isNeonAmbiguousFailure,
  isNeonPermissionRejection,
} from './errors';
import { NEON_API_BASE, neonJson, type NeonFetch } from './http';
import { readNeonApiKey, readNeonScope } from './scope';

export type NeonConnectionOptions = {
  readonly now?: () => Date;
  readonly fetch?: NeonFetch;
  readonly timeoutMs?: number;
};

/** One connect result: the new document plus its summary. */
export type NeonConnectionResult = {
  readonly document: NeonAccountDocument;
  readonly status: NeonAccountSummary;
};

type NeonProjectsPage = {
  readonly projects?: readonly {
    readonly id: string;
    readonly name?: string;
    readonly org_id?: string;
  }[];
};

/**
 * The Neon connection layer.
 *
 * One API key per Account plus an optional project/organization scope. The
 * key is stored in the Account document and never echoed; verify is a bounded
 * read that separates a rejected key from an ambiguous failure. The service
 * owns no storage.
 */
export class NeonConnectionService {
  private readonly now: () => Date;
  private readonly fetchImpl: NeonFetch;
  private readonly timeoutMs: number;

  constructor(options: NeonConnectionOptions = {}) {
    this.now = options.now ?? (() => new Date());
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  /** One Account's summary; never the API key. */
  status(document: NeonAccountDocument): NeonAccountSummary {
    return summarizeNeonAccount(document);
  }

  /** The connection state across Accounts. */
  report(documents: readonly NeonAccountDocument[]): NeonConnectionReport {
    return {
      configured: documents.length > 0,
      accounts: documents.map((document) => this.status(document)),
      checkedAt: this.now().toISOString(),
    };
  }

  /** Connect or update one Account; the scope is optional. */
  connect(
    existing: NeonAccountDocument | undefined,
    request: NeonConnectRequest,
  ): NeonConnectionResult {
    if (typeof request.account !== 'string' || request.account.trim() === '')
      throw new NeonConnectionError('Enter an account label.');
    if (['default', '__meta', '__proto__'].includes(request.account))
      throw new NeonConnectionError('Choose another account label.');
    const document: NeonAccountDocument = {
      account: request.account,
      apiKey: readNeonApiKey(request.neonApiKey),
      scope: request.scope === undefined ? (existing?.scope ?? {}) : readNeonScope(request.scope),
    };
    return { document, status: this.status(document) };
  }

  /** Narrow an Account's reads to one project or organization. */
  setScope(document: NeonAccountDocument, scope: NeonScope): NeonConnectionResult {
    const next: NeonAccountDocument = { ...document, scope: readNeonScope(scope) };
    return { document: next, status: this.status(next) };
  }

  /**
   * A bounded read proving the key works and the scope is visible.
   *
   * A 401/403 (or a 404 for a scoped project) is a rejection; a rate limit,
   * timeout or upstream fault is unavailable, never a rejection.
   */
  async verify(document: NeonAccountDocument): Promise<NeonVerification> {
    const checkedAt = this.now().toISOString();
    const base = { fetchImpl: this.fetchImpl, apiKey: document.apiKey, timeoutMs: this.timeoutMs };
    try {
      if (document.scope.projectId !== undefined) {
        const { value } = await neonJson<{ id?: string; name?: string }>({
          ...base,
          url: `${NEON_API_BASE}/projects/${encodeURIComponent(document.scope.projectId)}`,
          operation: 'Neon project read',
        });
        return {
          state: 'verified',
          message: `Neon accepted the key for project ${value.name ?? value.id ?? document.scope.projectId}.`,
          checkedAt,
        };
      }
      const { value } = await neonJson<NeonProjectsPage>({
        ...base,
        url: `${NEON_API_BASE}/projects?limit=400`,
        operation: 'Neon project list',
      });
      const projects = value.projects ?? [];
      if (
        document.scope.organizationId !== undefined &&
        !projects.some((project) => project.org_id === document.scope.organizationId)
      )
        return {
          state: 'rejected',
          message: `The key sees no project of organization ${document.scope.organizationId}.`,
          checkedAt,
        };
      return {
        state: 'verified',
        message: `Neon accepted the key; ${projects.length} project(s) are visible.`,
        checkedAt,
      };
    } catch (error) {
      if (
        isNeonPermissionRejection(error) ||
        (error instanceof NeonApiError && error.status === 404)
      )
        return {
          state: 'rejected',
          message: error instanceof Error ? error.message : 'Neon rejected the key.',
          checkedAt,
        };
      if (isNeonAmbiguousFailure(error))
        return {
          state: 'unavailable',
          message: error instanceof Error ? error.message : 'Neon could not be checked.',
          checkedAt,
        };
      throw error;
    }
  }
}
