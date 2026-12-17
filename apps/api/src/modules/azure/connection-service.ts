import type {
  AzureAccountSummary,
  AzureConnectRequest,
  AzureConnectionReport,
  AzureScope,
  AzureVerification,
} from '@ostia/contracts';
import { summarizeAzureAccount, type AzureAccountDocument } from './account';
import {
  AzureConnectionError,
  isAzureAmbiguousFailure,
  isAzurePermissionRejection,
} from './errors';
import { AZURE_MANAGEMENT, azureAccessToken, azureResourceJson, type AzureFetch } from './http';
import { readAzureClientId, readAzureClientSecret, readAzureScope } from './scope';

export type AzureConnectionOptions = {
  readonly now?: () => Date;
  readonly fetch?: AzureFetch;
  readonly timeoutMs?: number;
};

/** One connect result: the new document plus its summary. */
export type AzureConnectionResult = {
  readonly document: AzureAccountDocument;
  readonly status: AzureAccountSummary;
};

/**
 * The Azure connection layer.
 *
 * One service principal per Account plus a tenant/subscription scope. The
 * secret is stored in the Account document and never echoed; verify acquires a
 * token and reads one bounded ARM page, separating a rejected principal from
 * an ambiguous failure. The service owns no storage.
 */
export class AzureConnectionService {
  private readonly now: () => Date;
  private readonly fetchImpl: AzureFetch;
  private readonly timeoutMs: number;

  constructor(options: AzureConnectionOptions = {}) {
    this.now = options.now ?? (() => new Date());
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  /** One Account's summary; never the secret. */
  status(document: AzureAccountDocument): AzureAccountSummary {
    return summarizeAzureAccount(document);
  }

  /** The connection state across Accounts. */
  report(documents: readonly AzureAccountDocument[]): AzureConnectionReport {
    return {
      configured: documents.length > 0,
      accounts: documents.map((document) => this.status(document)),
      checkedAt: this.now().toISOString(),
    };
  }

  /** Connect or update one Account; the scope is required the first time. */
  connect(
    existing: AzureAccountDocument | undefined,
    request: AzureConnectRequest,
  ): AzureConnectionResult {
    if (typeof request.account !== 'string' || request.account.trim() === '')
      throw new AzureConnectionError('Enter an account label.');
    if (['default', '__meta', '__proto__'].includes(request.account))
      throw new AzureConnectionError('Choose another account label.');
    const scope = request.scope === undefined ? existing?.scope : readAzureScope(request.scope);
    if (scope === undefined)
      throw new AzureConnectionError('Enter the Azure tenant and subscription.');
    const document: AzureAccountDocument = {
      account: request.account,
      clientId: readAzureClientId(request.azureClientId),
      clientSecret: readAzureClientSecret(request.azureClientSecret),
      scope,
    };
    return { document, status: this.status(document) };
  }

  /** Change the tenant/subscription an Account's reads are bound to. */
  setScope(document: AzureAccountDocument, scope: AzureScope): AzureConnectionResult {
    const next: AzureAccountDocument = { ...document, scope: readAzureScope(scope) };
    return { document: next, status: this.status(next) };
  }

  /**
   * A bounded read proving the principal works in the tenant and subscription.
   *
   * A 400/401/403 is a rejection; a rate limit, timeout or upstream fault is
   * unavailable, never a rejection.
   */
  async verify(document: AzureAccountDocument): Promise<AzureVerification> {
    const checkedAt = this.now().toISOString();
    try {
      const token = await azureAccessToken({
        fetchImpl: this.fetchImpl,
        tenantId: document.scope.tenantId,
        clientId: document.clientId,
        clientSecret: document.clientSecret,
        timeoutMs: this.timeoutMs,
      });
      const url = new URL(
        `/subscriptions/${encodeURIComponent(document.scope.subscriptionId)}/resources`,
        AZURE_MANAGEMENT,
      );
      url.searchParams.set('api-version', '2021-04-01');
      url.searchParams.set('$top', '1');
      await azureResourceJson<{ value?: readonly unknown[] }>({
        fetchImpl: this.fetchImpl,
        token,
        url: url.toString(),
        operation: 'Azure credential check',
        timeoutMs: this.timeoutMs,
      });
      return {
        state: 'verified',
        message: `Azure accepted the service principal for subscription ${document.scope.subscriptionId}.`,
        checkedAt,
      };
    } catch (error) {
      if (isAzurePermissionRejection(error))
        return {
          state: 'rejected',
          message: error instanceof Error ? error.message : 'Azure rejected the principal.',
          checkedAt,
        };
      if (isAzureAmbiguousFailure(error))
        return {
          state: 'unavailable',
          message: error instanceof Error ? error.message : 'Azure could not be checked.',
          checkedAt,
        };
      throw error;
    }
  }
}
