import type { Context7AccountSummary, Context7Teamspace } from '@ostia/contracts';
import { isRecord } from '../../../record';
import { Context7ConnectionError } from './errors';
import { context7LedgerScope } from './teamspace';

/** One Account's stored Context7 connection: a key and nothing else. */
export type Context7AccountDocument = {
  readonly account: string;
  readonly apiKey: string;
};

/** The Credential field holding one Account's Context7 connection document. */
export const CONTEXT7_CONNECTION_FIELD = 'context7Connection';

/** A Context7 API key is opaque; only its length is checked. */
export function readContext7ApiKey(value: unknown): string {
  if (typeof value !== 'string' || value.trim().length < 8 || value.trim().length > 512)
    throw new Context7ConnectionError('Enter the Context7 API key.');
  return value.trim();
}

/** Parse one stored Account document; an unreadable one is an error, not empty. */
export function parseContext7AccountDocument(value: unknown): Context7AccountDocument {
  let parsed: unknown = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch {
      throw new Error('Invalid shared Context7 connection');
    }
  }
  if (!isRecord(parsed) || typeof parsed.account !== 'string' || parsed.account === '')
    throw new Error('Invalid shared Context7 connection');
  return { account: parsed.account, apiKey: readContext7ApiKey(parsed.apiKey) };
}

/** Serialize one Account document; the key stays inside it. */
export function serializeContext7AccountDocument(document: Context7AccountDocument): string {
  return JSON.stringify({ __version: 1, ...document });
}

/** One Account's summary; the ledger comes from its verified teamspace, never the key. */
export function summarizeContext7Account(
  document: Context7AccountDocument,
  teamspace?: Context7Teamspace,
): Context7AccountSummary {
  return {
    account: document.account,
    configured: true,
    teamspace: teamspace ?? null,
    ledger: teamspace ? context7LedgerScope(teamspace.id) : null,
  };
}
