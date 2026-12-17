import type {
  UpstashAccountSummary,
  UpstashConnectRequest,
  UpstashConnectionReport,
  UpstashDataCredentialRequest,
} from '@ostia/contracts';
import type { UpstashAccountDocument } from './account';
import { UpstashConnectionError } from './errors';
import {
  readUpstashApiKey,
  readUpstashDataToken,
  readUpstashEmail,
  readUpstashEndpoint,
  readUpstashScope,
  type UpstashScope,
} from './scope';

export type UpstashConnectionOptions = { readonly now?: () => Date };

/** One connect result: the new document plus its summary. */
export type UpstashConnectionResult = {
  readonly document: UpstashAccountDocument;
  readonly status: UpstashAccountSummary;
};

/**
 * The Upstash connection layer.
 *
 * The management credentials (email + Developer API key) and the data-plane
 * credentials (REST host + Bearer token) are stored and summarized apart, so
 * a data-plane change never rewrites the management key and an inventory read
 * never needs the REST token. The service owns no storage.
 */
export class UpstashConnectionService {
  private readonly now: () => Date;

  constructor(options: UpstashConnectionOptions = {}) {
    this.now = options.now ?? (() => new Date());
  }

  /** One Account's summary; never the API key or the REST token. */
  status(document: UpstashAccountDocument): UpstashAccountSummary {
    return {
      account: document.account,
      management: { configured: true, email: document.management.email },
      data:
        document.data === undefined
          ? { configured: false }
          : { configured: true, endpoint: document.data.endpoint },
      scope: document.scope,
    };
  }

  /** The connection state across Accounts. */
  report(documents: readonly UpstashAccountDocument[]): UpstashConnectionReport {
    return {
      configured: documents.length > 0,
      accounts: documents.map((document) => this.status(document)),
      checkedAt: this.now().toISOString(),
    };
  }

  /** Connect or update one Account; the data plane is optional. */
  connect(
    existing: UpstashAccountDocument | undefined,
    request: UpstashConnectRequest,
  ): UpstashConnectionResult {
    if (typeof request.account !== 'string' || request.account.trim() === '')
      throw new UpstashConnectionError('Enter an account label.');
    if (['default', '__meta', '__proto__'].includes(request.account))
      throw new UpstashConnectionError('Choose another account label.');
    const management = {
      email: readUpstashEmail(request.upstashEmail),
      apiKey: readUpstashApiKey(request.upstashApiKey),
    };
    const data =
      request.redisUrl === undefined && request.redisToken === undefined
        ? existing?.data
        : readData(request.redisUrl, request.redisToken);
    const document: UpstashAccountDocument = {
      account: request.account,
      management,
      ...(data === undefined ? {} : { data }),
      scope:
        request.scope === undefined ? (existing?.scope ?? {}) : readUpstashScope(request.scope),
    };
    return { document, status: this.status(document) };
  }

  /** Replace only the data-plane credentials; the management key is untouched. */
  setData(
    document: UpstashAccountDocument,
    request: UpstashDataCredentialRequest,
  ): UpstashConnectionResult {
    const data = readData(request.redisUrl, request.redisToken);
    const next: UpstashAccountDocument = {
      ...document,
      data,
      ...(request.scope === undefined ? {} : { scope: readUpstashScope(request.scope) }),
    };
    return { document: next, status: this.status(next) };
  }

  /** Forget the data-plane credentials; the management plane still reads. */
  clearData(document: UpstashAccountDocument): UpstashConnectionResult {
    const { data: _data, ...rest } = document;
    void _data;
    const next: UpstashAccountDocument = rest;
    return { document: next, status: this.status(next) };
  }

  /** Narrow an Account's data-plane reads to one database or region. */
  setScope(document: UpstashAccountDocument, scope: UpstashScope): UpstashConnectionResult {
    const next: UpstashAccountDocument = { ...document, scope: readUpstashScope(scope) };
    return { document: next, status: this.status(next) };
  }
}

function readData(url: unknown, token: unknown) {
  return { endpoint: readUpstashEndpoint(url), token: readUpstashDataToken(token) };
}
