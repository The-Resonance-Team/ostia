import type { FirecrawlAccountSummary } from '@ostia/contracts';
import { isRecord } from '../../../record';
import { readFirecrawlApiKey } from './scope';
import { firecrawlPoolScope, type FirecrawlPool } from './scope';

/** One Account's stored Firecrawl connection: a key and nothing else. */
export type FirecrawlAccountDocument = {
  readonly account: string;
  readonly apiKey: string;
};

/** The Credential field holding one Account's Firecrawl connection document. */
export const FIRECRAWL_CONNECTION_FIELD = 'firecrawlConnection';

/** Parse one stored Account document; an unreadable one is an error, not empty. */
export function parseFirecrawlAccountDocument(value: unknown): FirecrawlAccountDocument {
  let parsed: unknown = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch {
      throw new Error('Invalid shared Firecrawl connection');
    }
  }
  if (!isRecord(parsed) || typeof parsed.account !== 'string' || parsed.account === '')
    throw new Error('Invalid shared Firecrawl connection');
  return { account: parsed.account, apiKey: readFirecrawlApiKey(parsed.apiKey) };
}

/** Serialize one Account document; the key stays inside it. */
export function serializeFirecrawlAccountDocument(document: FirecrawlAccountDocument): string {
  return JSON.stringify({ __version: 1, ...document });
}

/** One Account's non-secret summary; the pool is the conservative scope. */
export function summarizeFirecrawlAccount(
  document: FirecrawlAccountDocument,
  pool: FirecrawlPool = firecrawlPoolScope(),
): FirecrawlAccountSummary {
  return { account: document.account, configured: true, pool };
}
