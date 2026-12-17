import type {
  GrafanaCloudAccountSummary,
  GrafanaCloudConnectRequest,
  GrafanaCloudConnectionReport,
  GrafanaCloudScope,
  GrafanaCloudVerification,
} from '@ostia/contracts';
import { summarizeGrafanaCloudAccount, type GrafanaCloudAccountDocument } from './account';
import {
  GrafanaCloudApiError,
  GrafanaCloudConnectionError,
  isGrafanaCloudAmbiguousFailure,
  isGrafanaCloudPermissionRejection,
} from './errors';
import { GRAFANA_CLOUD_API_BASE, grafanaCloudJson, type GrafanaCloudFetch } from './http';
import { readGrafanaCloudScope, readGrafanaCloudToken } from './scope';

export type GrafanaCloudConnectionOptions = {
  readonly now?: () => Date;
  readonly fetch?: GrafanaCloudFetch;
  readonly timeoutMs?: number;
};

/** One connect result: the new document plus its summary. */
export type GrafanaCloudConnectionResult = {
  readonly document: GrafanaCloudAccountDocument;
  readonly status: GrafanaCloudAccountSummary;
};

type GrafanaStacksPage = {
  readonly items?: readonly { readonly id?: number; readonly slug?: string }[];
};

/**
 * The Grafana Cloud connection layer.
 *
 * One Cloud Access Policy token per Account plus the organization it is used
 * for. The token is stored in the Account document and never echoed; verify is
 * a bounded stack read that separates a rejected token from an ambiguous
 * failure. The service owns no storage.
 */
export class GrafanaCloudConnectionService {
  private readonly now: () => Date;
  private readonly fetchImpl: GrafanaCloudFetch;
  private readonly timeoutMs: number;

  constructor(options: GrafanaCloudConnectionOptions = {}) {
    this.now = options.now ?? (() => new Date());
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  /** One Account's summary; never the token. */
  status(document: GrafanaCloudAccountDocument): GrafanaCloudAccountSummary {
    return summarizeGrafanaCloudAccount(document);
  }

  /** The connection state across Accounts. */
  report(documents: readonly GrafanaCloudAccountDocument[]): GrafanaCloudConnectionReport {
    return {
      configured: documents.length > 0,
      accounts: documents.map((document) => this.status(document)),
      checkedAt: this.now().toISOString(),
    };
  }

  /** Connect or update one Account; the organization is required the first time. */
  connect(
    existing: GrafanaCloudAccountDocument | undefined,
    request: GrafanaCloudConnectRequest,
  ): GrafanaCloudConnectionResult {
    if (typeof request.account !== 'string' || request.account.trim() === '')
      throw new GrafanaCloudConnectionError('Enter an account label.');
    if (['default', '__meta', '__proto__'].includes(request.account))
      throw new GrafanaCloudConnectionError('Choose another account label.');
    const scope =
      request.scope === undefined ? existing?.scope : readGrafanaCloudScope(request.scope);
    if (scope === undefined)
      throw new GrafanaCloudConnectionError('Enter the Grafana Cloud organization slug.');
    const document: GrafanaCloudAccountDocument = {
      account: request.account,
      token: readGrafanaCloudToken(request.grafanaCloudApiToken),
      scope,
    };
    return { document, status: this.status(document) };
  }

  /** Point an Account's reads at another organization. */
  setScope(
    document: GrafanaCloudAccountDocument,
    scope: GrafanaCloudScope,
  ): GrafanaCloudConnectionResult {
    const next: GrafanaCloudAccountDocument = {
      ...document,
      scope: readGrafanaCloudScope(scope),
    };
    return { document: next, status: this.status(next) };
  }

  /**
   * A bounded read proving the token works for the organization.
   *
   * A 401/403 (or a 404 for an unknown organization) is a rejection; a rate
   * limit, timeout or upstream fault is unavailable, never a rejection.
   */
  async verify(document: GrafanaCloudAccountDocument): Promise<GrafanaCloudVerification> {
    const checkedAt = this.now().toISOString();
    try {
      const { value } = await grafanaCloudJson<GrafanaStacksPage>({
        fetchImpl: this.fetchImpl,
        token: document.token,
        url: `${GRAFANA_CLOUD_API_BASE}/orgs/${encodeURIComponent(document.scope.organization)}/instances`,
        operation: 'Grafana Cloud stack list',
        timeoutMs: this.timeoutMs,
      });
      return {
        state: 'verified',
        message: `Grafana Cloud accepted the token for organization ${document.scope.organization}; ${value.items?.length ?? 0} stack(s) are visible.`,
        checkedAt,
      };
    } catch (error) {
      if (
        isGrafanaCloudPermissionRejection(error) ||
        (error instanceof GrafanaCloudApiError && error.status === 404)
      )
        return {
          state: 'rejected',
          message: error instanceof Error ? error.message : 'Grafana Cloud rejected the token.',
          checkedAt,
        };
      if (isGrafanaCloudAmbiguousFailure(error))
        return {
          state: 'unavailable',
          message: error instanceof Error ? error.message : 'Grafana Cloud could not be checked.',
          checkedAt,
        };
      throw error;
    }
  }
}
