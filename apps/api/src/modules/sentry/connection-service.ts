import type {
  SentryAccountSummary,
  SentryConnectRequest,
  SentryConnectionReport,
  SentryScope,
  SentryVerification,
} from '@ostia/contracts';
import { summarizeSentryAccount, type SentryAccountDocument } from './account';
import {
  SentryApiError,
  SentryConnectionError,
  isSentryAmbiguousFailure,
  isSentryPermissionRejection,
} from './errors';
import { SENTRY_API_BASE, sentryJson, type SentryFetch } from './http';
import { readSentryScope, readSentryToken } from './scope';

export type SentryConnectionOptions = {
  readonly now?: () => Date;
  readonly fetch?: SentryFetch;
  readonly timeoutMs?: number;
};

/** One connect result: the new document plus its summary. */
export type SentryConnectionResult = {
  readonly document: SentryAccountDocument;
  readonly status: SentryAccountSummary;
};

type SentryOrganization = {
  readonly id: string;
  readonly slug: string;
};

/**
 * The Sentry connection layer.
 *
 * One auth token per Account plus an optional organization scope. The token is
 * stored in the Account document and never echoed; verify proves the token and
 * the scope by listing organizations, separating a rejected token from an
 * ambiguous failure. The service owns no storage.
 */
export class SentryConnectionService {
  private readonly now: () => Date;
  private readonly fetchImpl: SentryFetch;
  private readonly timeoutMs: number;

  constructor(options: SentryConnectionOptions = {}) {
    this.now = options.now ?? (() => new Date());
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  /** One Account's summary; never the token. */
  status(document: SentryAccountDocument): SentryAccountSummary {
    return summarizeSentryAccount(document);
  }

  /** The connection state across Accounts. */
  report(documents: readonly SentryAccountDocument[]): SentryConnectionReport {
    return {
      configured: documents.length > 0,
      accounts: documents.map((document) => this.status(document)),
      checkedAt: this.now().toISOString(),
    };
  }

  /** Connect or update one Account; the scope is optional. */
  connect(
    existing: SentryAccountDocument | undefined,
    request: SentryConnectRequest,
  ): SentryConnectionResult {
    if (typeof request.account !== 'string' || request.account.trim() === '')
      throw new SentryConnectionError('Enter an account label.');
    if (['default', '__meta', '__proto__'].includes(request.account))
      throw new SentryConnectionError('Choose another account label.');
    const document: SentryAccountDocument = {
      account: request.account,
      token: readSentryToken(request.sentryAuthToken),
      scope: request.scope === undefined ? (existing?.scope ?? {}) : readSentryScope(request.scope),
    };
    return { document, status: this.status(document) };
  }

  /** Narrow an Account's reads to one organization. */
  setScope(document: SentryAccountDocument, scope: SentryScope): SentryConnectionResult {
    const next: SentryAccountDocument = { ...document, scope: readSentryScope(scope) };
    return { document: next, status: this.status(next) };
  }

  /**
   * A bounded read proving the token works and the scope is visible.
   *
   * A 401/403 (or a 404 for a scoped organization) is a rejection; a rate
   * limit, timeout or upstream fault is unavailable, never a rejection.
   */
  async verify(document: SentryAccountDocument): Promise<SentryVerification> {
    const checkedAt = this.now().toISOString();
    try {
      const { value: organizations } = await sentryJson<readonly SentryOrganization[]>({
        fetchImpl: this.fetchImpl,
        token: document.token,
        url: `${SENTRY_API_BASE}/organizations/?per_page=100`,
        operation: 'Sentry organization list',
        timeoutMs: this.timeoutMs,
      });
      if (
        document.scope.organization !== undefined &&
        !organizations.some((organization) => organization.slug === document.scope.organization)
      )
        return {
          state: 'rejected',
          message: `The token sees no organization ${document.scope.organization}.`,
          checkedAt,
        };
      return {
        state: 'verified',
        message: `Sentry accepted the token; ${organizations.length} organization(s) are visible.`,
        checkedAt,
      };
    } catch (error) {
      if (
        isSentryPermissionRejection(error) ||
        (error instanceof SentryApiError && error.status === 404)
      )
        return {
          state: 'rejected',
          message: error instanceof Error ? error.message : 'Sentry rejected the token.',
          checkedAt,
        };
      if (isSentryAmbiguousFailure(error))
        return {
          state: 'unavailable',
          message: error instanceof Error ? error.message : 'Sentry could not be checked.',
          checkedAt,
        };
      throw error;
    }
  }
}
