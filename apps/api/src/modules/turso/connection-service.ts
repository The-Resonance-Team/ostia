import type {
  TursoAccountSummary,
  TursoConnectRequest,
  TursoConnectionReport,
  TursoScope,
  TursoVerification,
} from '@ostia/contracts';
import { summarizeTursoAccount, type TursoAccountDocument } from './account';
import {
  TursoConnectionError,
  isTursoAmbiguousFailure,
  isTursoPermissionRejection,
} from './errors';
import { TURSO_API_BASE, tursoJson, type TursoFetch } from './http';
import { readTursoApiToken, readTursoScope } from './scope';

export type TursoConnectionOptions = {
  readonly now?: () => Date;
  readonly fetch?: TursoFetch;
  readonly timeoutMs?: number;
};

/** One connect result: the new document plus its summary. */
export type TursoConnectionResult = {
  readonly document: TursoAccountDocument;
  readonly status: TursoAccountSummary;
};

type TursoOrganization = { readonly name: string; readonly slug: string };

/**
 * The Turso connection layer.
 *
 * One platform token per Account plus an optional organization/group scope.
 * The token is stored in the Account document and never echoed; verify is a
 * bounded organization read that separates a rejected token from an
 * ambiguous failure. The service owns no storage.
 */
export class TursoConnectionService {
  private readonly now: () => Date;
  private readonly fetchImpl: TursoFetch;
  private readonly timeoutMs: number;

  constructor(options: TursoConnectionOptions = {}) {
    this.now = options.now ?? (() => new Date());
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  /** One Account's summary; never the platform token. */
  status(document: TursoAccountDocument): TursoAccountSummary {
    return summarizeTursoAccount(document);
  }

  /** The connection state across Accounts. */
  report(documents: readonly TursoAccountDocument[]): TursoConnectionReport {
    return {
      configured: documents.length > 0,
      accounts: documents.map((document) => this.status(document)),
      checkedAt: this.now().toISOString(),
    };
  }

  /** Connect or update one Account; the scope is optional. */
  connect(
    existing: TursoAccountDocument | undefined,
    request: TursoConnectRequest,
  ): TursoConnectionResult {
    if (typeof request.account !== 'string' || request.account.trim() === '')
      throw new TursoConnectionError('Enter an account label.');
    if (['default', '__meta', '__proto__'].includes(request.account))
      throw new TursoConnectionError('Choose another account label.');
    const document: TursoAccountDocument = {
      account: request.account,
      apiToken: readTursoApiToken(request.tursoApiToken),
      scope: request.scope === undefined ? (existing?.scope ?? {}) : readTursoScope(request.scope),
    };
    return { document, status: this.status(document) };
  }

  /** Narrow an Account's reads to one organization or group. */
  setScope(document: TursoAccountDocument, scope: TursoScope): TursoConnectionResult {
    const next: TursoAccountDocument = { ...document, scope: readTursoScope(scope) };
    return { document: next, status: this.status(next) };
  }

  /**
   * A bounded read proving the token works and the scope is visible.
   *
   * A 401/403 is a rejection; a rate limit, timeout or upstream fault is
   * unavailable, never a rejection. A scoped organization the token cannot
   * see is a rejection with its own message.
   */
  async verify(document: TursoAccountDocument): Promise<TursoVerification> {
    const checkedAt = this.now().toISOString();
    try {
      const { value } = await tursoJson<readonly TursoOrganization[]>({
        fetchImpl: this.fetchImpl,
        apiToken: document.apiToken,
        url: `${TURSO_API_BASE}/v1/organizations`,
        operation: 'Turso organization list',
        timeoutMs: this.timeoutMs,
      });
      if (!Array.isArray(value))
        throw new TursoConnectionError('Turso returned an unreadable organization list.');
      if (
        document.scope.organizationSlug !== undefined &&
        !value.some((organization) => organization.slug === document.scope.organizationSlug)
      )
        return {
          state: 'rejected',
          message: `The token sees no organization ${document.scope.organizationSlug}.`,
          checkedAt,
        };
      return {
        state: 'verified',
        message: `Turso accepted the token; ${value.length} organization(s) are visible.`,
        checkedAt,
      };
    } catch (error) {
      if (isTursoPermissionRejection(error))
        return {
          state: 'rejected',
          message: error instanceof Error ? error.message : 'Turso rejected the token.',
          checkedAt,
        };
      if (isTursoAmbiguousFailure(error))
        return {
          state: 'unavailable',
          message: error instanceof Error ? error.message : 'Turso could not be checked.',
          checkedAt,
        };
      throw error;
    }
  }
}
