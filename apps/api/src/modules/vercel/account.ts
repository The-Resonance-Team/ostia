import type { VercelAccountSummary, VercelScope } from '@ostia/contracts';
import { isRecord } from '../../record';
import { readVercelScope, readVercelToken } from './scope';

/** One Account's stored Vercel connection: the access token and its scope. */
export type VercelAccountDocument = {
  readonly account: string;
  readonly token: string;
  readonly scope: VercelScope;
};

/** The Credential field holding one Account's Vercel connection document. */
export const VERCEL_CONNECTION_FIELD = 'vercelConnection';

/** Parse one stored Account document; an unreadable one is an error, not empty. */
export function parseVercelAccountDocument(value: unknown): VercelAccountDocument {
  let parsed: unknown = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch {
      throw new Error('Invalid shared Vercel connection');
    }
  }
  if (!isRecord(parsed) || typeof parsed.account !== 'string' || parsed.account === '')
    throw new Error('Invalid shared Vercel connection');
  return {
    account: parsed.account,
    token: readVercelToken(parsed.token),
    scope: readVercelScope(parsed.scope),
  };
}

/** Serialize one Account document; the token stays inside it. */
export function serializeVercelAccountDocument(document: VercelAccountDocument): string {
  return JSON.stringify({ __version: 1, ...document });
}

/** One Account's non-secret summary. */
export function summarizeVercelAccount(document: VercelAccountDocument): VercelAccountSummary {
  return { account: document.account, configured: true, scope: document.scope };
}
