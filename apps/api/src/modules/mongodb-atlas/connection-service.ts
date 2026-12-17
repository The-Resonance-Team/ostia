import type {
  AtlasAccountSummary,
  AtlasConnectRequest,
  AtlasConnectionReport,
  AtlasScope,
  AtlasVerification,
} from '@ostia/contracts';
import { summarizeAtlasAccount, type AtlasAccountDocument } from './account';
import {
  AtlasApiError,
  AtlasConnectionError,
  isAtlasAmbiguousFailure,
  isAtlasPermissionRejection,
} from './errors';
import { ATLAS_API_BASE, ATLAS_GROUPS_ACCEPT, atlasJson, type AtlasFetch } from './http';
import { readAtlasPrivateKey, readAtlasPublicKey, readAtlasScope } from './scope';

export type AtlasConnectionOptions = {
  readonly now?: () => Date;
  readonly fetch?: AtlasFetch;
  readonly timeoutMs?: number;
};

/** One connect result: the new document plus its summary. */
export type AtlasConnectionResult = {
  readonly document: AtlasAccountDocument;
  readonly status: AtlasAccountSummary;
};

type AtlasGroup = { readonly id?: string; readonly name?: string };
type AtlasPage<T> = { readonly results?: readonly T[]; readonly totalCount?: number };

/**
 * The MongoDB Atlas connection layer.
 *
 * One Digest key pair per Account plus an optional project scope. The private
 * key is stored in the Account document and never echoed; verify is a bounded
 * project read that separates a rejected key from an ambiguous failure. The
 * service owns no storage.
 */
export class AtlasConnectionService {
  private readonly now: () => Date;
  private readonly fetchImpl: AtlasFetch;
  private readonly timeoutMs: number;

  constructor(options: AtlasConnectionOptions = {}) {
    this.now = options.now ?? (() => new Date());
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  /** One Account's summary; never the private key. */
  status(document: AtlasAccountDocument): AtlasAccountSummary {
    return summarizeAtlasAccount(document);
  }

  /** The connection state across Accounts. */
  report(documents: readonly AtlasAccountDocument[]): AtlasConnectionReport {
    return {
      configured: documents.length > 0,
      accounts: documents.map((document) => this.status(document)),
      checkedAt: this.now().toISOString(),
    };
  }

  /** Connect or update one Account; the scope is optional. */
  connect(
    existing: AtlasAccountDocument | undefined,
    request: AtlasConnectRequest,
  ): AtlasConnectionResult {
    if (typeof request.account !== 'string' || request.account.trim() === '')
      throw new AtlasConnectionError('Enter an account label.');
    if (['default', '__meta', '__proto__'].includes(request.account))
      throw new AtlasConnectionError('Choose another account label.');
    const document: AtlasAccountDocument = {
      account: request.account,
      publicKey: readAtlasPublicKey(request.mongodbAtlasPublicKey),
      privateKey: readAtlasPrivateKey(request.mongodbAtlasPrivateKey),
      scope: request.scope === undefined ? (existing?.scope ?? {}) : readAtlasScope(request.scope),
    };
    return { document, status: this.status(document) };
  }

  /** Narrow an Account's reads to one project. */
  setScope(document: AtlasAccountDocument, scope: AtlasScope): AtlasConnectionResult {
    const next: AtlasAccountDocument = { ...document, scope: readAtlasScope(scope) };
    return { document: next, status: this.status(next) };
  }

  /**
   * A bounded read proving the key pair works and the scope is visible.
   *
   * A 401/403 (or a 404 for a scoped project) is a rejection; a rate limit,
   * timeout or upstream fault is unavailable, never a rejection.
   */
  async verify(document: AtlasAccountDocument): Promise<AtlasVerification> {
    const checkedAt = this.now().toISOString();
    const base = {
      fetchImpl: this.fetchImpl,
      publicKey: document.publicKey,
      privateKey: document.privateKey,
      accept: ATLAS_GROUPS_ACCEPT,
      timeoutMs: this.timeoutMs,
    };
    try {
      if (document.scope.projectId !== undefined) {
        const { value } = await atlasJson<AtlasGroup>({
          ...base,
          url: `${ATLAS_API_BASE}/groups/${encodeURIComponent(document.scope.projectId)}`,
          operation: 'Atlas project read',
        });
        return {
          state: 'verified',
          message: `Atlas accepted the key for project ${value.name ?? document.scope.projectId}.`,
          checkedAt,
        };
      }
      const { value } = await atlasJson<AtlasPage<AtlasGroup>>({
        ...base,
        url: `${ATLAS_API_BASE}/groups?pageNum=1&itemsPerPage=1`,
        operation: 'Atlas project list',
      });
      return {
        state: 'verified',
        message: `Atlas accepted the key; ${value.totalCount ?? value.results?.length ?? 0} project(s) are visible.`,
        checkedAt,
      };
    } catch (error) {
      if (
        isAtlasPermissionRejection(error) ||
        (error instanceof AtlasApiError && error.status === 404)
      )
        return {
          state: 'rejected',
          message: error instanceof Error ? error.message : 'Atlas rejected the key.',
          checkedAt,
        };
      if (isAtlasAmbiguousFailure(error))
        return {
          state: 'unavailable',
          message: error instanceof Error ? error.message : 'Atlas could not be checked.',
          checkedAt,
        };
      throw error;
    }
  }
}
