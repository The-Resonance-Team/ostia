import type { NeonAccountSummary, NeonScope } from '@ostia/contracts';
import { isRecord } from '../../record';
import { readNeonApiKey, readNeonScope } from './scope';

/** One Account's stored Neon connection: the API key and its read scope. */
export type NeonAccountDocument = {
  readonly account: string;
  readonly apiKey: string;
  readonly scope: NeonScope;
};

/** The Credential field holding one Account's Neon connection document. */
export const NEON_CONNECTION_FIELD = 'neonConnection';

/** Parse one stored Account document; an unreadable one is an error, not empty. */
export function parseNeonAccountDocument(value: unknown): NeonAccountDocument {
  let parsed: unknown = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch {
      throw new Error('Invalid shared Neon connection');
    }
  }
  if (!isRecord(parsed) || typeof parsed.account !== 'string' || parsed.account === '')
    throw new Error('Invalid shared Neon connection');
  return {
    account: parsed.account,
    apiKey: readNeonApiKey(parsed.apiKey),
    scope: readNeonScope(parsed.scope),
  };
}

/** Serialize one Account document; the key stays inside it. */
export function serializeNeonAccountDocument(document: NeonAccountDocument): string {
  return JSON.stringify({ __version: 1, ...document });
}

/** One Account's non-secret summary. */
export function summarizeNeonAccount(document: NeonAccountDocument): NeonAccountSummary {
  return { account: document.account, configured: true, scope: document.scope };
}
