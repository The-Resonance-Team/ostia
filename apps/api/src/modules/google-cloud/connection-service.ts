import type {
  GoogleCloudAccountSummary,
  GoogleCloudConnectRequest,
  GoogleCloudConnectionReport,
  GoogleCloudScope,
  GoogleCloudVerification,
} from '@ostia/contracts';
import { summarizeGoogleCloudAccount, type GoogleCloudAccountDocument } from './account';
import {
  isGoogleCloudAmbiguousFailure,
  isGoogleCloudPermissionRejection,
  GoogleCloudConnectionError,
} from './errors';
import {
  GOOGLE_ASSET_BASE,
  googleAccessToken,
  googleAssetJson,
  googleServiceAccount,
  type GoogleCloudFetch,
} from './http';
import { assetParent, readGoogleCloudScope, readGoogleServiceAccountKey } from './scope';

export type GoogleCloudConnectionOptions = {
  readonly now?: () => Date;
  readonly fetch?: GoogleCloudFetch;
  readonly timeoutMs?: number;
};

/** One connect result: the new document plus its summary. */
export type GoogleCloudConnectionResult = {
  readonly document: GoogleCloudAccountDocument;
  readonly status: GoogleCloudAccountSummary;
};

/**
 * The Google Cloud connection layer.
 *
 * One service account key per Account plus a project/organization scope. The
 * key is stored in the Account document and never echoed; verify signs a JWT,
 * exchanges it for a token and reads one bounded asset page, separating a
 * rejected key from an ambiguous failure. The service owns no storage.
 */
export class GoogleCloudConnectionService {
  private readonly now: () => Date;
  private readonly fetchImpl: GoogleCloudFetch;
  private readonly timeoutMs: number;

  constructor(options: GoogleCloudConnectionOptions = {}) {
    this.now = options.now ?? (() => new Date());
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  /** One Account's summary; never the key. */
  status(document: GoogleCloudAccountDocument): GoogleCloudAccountSummary {
    return summarizeGoogleCloudAccount(document);
  }

  /** The connection state across Accounts. */
  report(documents: readonly GoogleCloudAccountDocument[]): GoogleCloudConnectionReport {
    return {
      configured: documents.length > 0,
      accounts: documents.map((document) => this.status(document)),
      checkedAt: this.now().toISOString(),
    };
  }

  /** Connect or update one Account; the scope is required the first time. */
  connect(
    existing: GoogleCloudAccountDocument | undefined,
    request: GoogleCloudConnectRequest,
  ): GoogleCloudConnectionResult {
    if (typeof request.account !== 'string' || request.account.trim() === '')
      throw new GoogleCloudConnectionError('Enter an account label.');
    if (['default', '__meta', '__proto__'].includes(request.account))
      throw new GoogleCloudConnectionError('Choose another account label.');
    const scope =
      request.scope === undefined ? existing?.scope : readGoogleCloudScope(request.scope);
    if (scope === undefined)
      throw new GoogleCloudConnectionError(
        'Choose exactly one Google Cloud scope: a project or an organization.',
      );
    const document: GoogleCloudAccountDocument = {
      account: request.account,
      serviceAccountKey: readGoogleServiceAccountKey(request.googleCloudServiceAccountKey),
      scope,
    };
    return { document, status: this.status(document) };
  }

  /** Narrow an Account's reads to one project or organization. */
  setScope(
    document: GoogleCloudAccountDocument,
    scope: GoogleCloudScope,
  ): GoogleCloudConnectionResult {
    const next: GoogleCloudAccountDocument = { ...document, scope: readGoogleCloudScope(scope) };
    return { document: next, status: this.status(next) };
  }

  /**
   * A bounded read proving the key works and the scope is visible.
   *
   * A 400/401/403 is a rejection; a rate limit, timeout or upstream fault is
   * unavailable, never a rejection.
   */
  async verify(document: GoogleCloudAccountDocument): Promise<GoogleCloudVerification> {
    const checkedAt = this.now().toISOString();
    try {
      const token = await googleAccessToken(
        googleServiceAccount(document.serviceAccountKey),
        this.fetchImpl,
        this.timeoutMs,
      );
      const parent = assetParent(document.scope);
      await googleAssetJson<{ assets?: readonly unknown[] }>({
        fetchImpl: this.fetchImpl,
        token,
        url: `${GOOGLE_ASSET_BASE}/${parent}/assets?pageSize=1`,
        operation: 'Google Cloud credential check',
        timeoutMs: this.timeoutMs,
      });
      return {
        state: 'verified',
        message: `Google Cloud accepted the service account for ${parent}.`,
        checkedAt,
      };
    } catch (error) {
      if (isGoogleCloudPermissionRejection(error))
        return {
          state: 'rejected',
          message: error instanceof Error ? error.message : 'Google Cloud rejected the key.',
          checkedAt,
        };
      if (isGoogleCloudAmbiguousFailure(error))
        return {
          state: 'unavailable',
          message: error instanceof Error ? error.message : 'Google Cloud could not be checked.',
          checkedAt,
        };
      throw error;
    }
  }
}
