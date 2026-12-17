import type { AzureAccountSummary, AzureScope } from '@ostia/contracts';
import { isRecord } from '../../record';
import { readAzureClientId, readAzureClientSecret, readAzureScope } from './scope';

/** One Account's stored Azure connection: the service principal and its scope. */
export type AzureAccountDocument = {
  readonly account: string;
  readonly clientId: string;
  readonly clientSecret: string;
  readonly scope: AzureScope;
};

/** The Credential field holding one Account's Azure connection document. */
export const AZURE_CONNECTION_FIELD = 'azureConnection';

/** Parse one stored Account document; an unreadable one is an error, not empty. */
export function parseAzureAccountDocument(value: unknown): AzureAccountDocument {
  let parsed: unknown = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch {
      throw new Error('Invalid shared Azure connection');
    }
  }
  if (!isRecord(parsed) || typeof parsed.account !== 'string' || parsed.account === '')
    throw new Error('Invalid shared Azure connection');
  return {
    account: parsed.account,
    clientId: readAzureClientId(parsed.clientId),
    clientSecret: readAzureClientSecret(parsed.clientSecret),
    scope: readAzureScope(parsed.scope),
  };
}

/** Serialize one Account document; the secret stays inside it. */
export function serializeAzureAccountDocument(document: AzureAccountDocument): string {
  return JSON.stringify({ __version: 1, ...document });
}

/** One Account's non-secret summary. */
export function summarizeAzureAccount(document: AzureAccountDocument): AzureAccountSummary {
  return { account: document.account, configured: true, scope: document.scope };
}
