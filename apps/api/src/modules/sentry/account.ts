import type { SentryAccountSummary, SentryScope } from '@ostia/contracts';
import { isRecord } from '../../record';
import { readSentryScope, readSentryToken } from './scope';

/** One Account's stored Sentry connection: the auth token and its scope. */
export type SentryAccountDocument = {
  readonly account: string;
  readonly token: string;
  readonly scope: SentryScope;
};

/** The Credential field holding one Account's Sentry connection document. */
export const SENTRY_CONNECTION_FIELD = 'sentryConnection';

/** Parse one stored Account document; an unreadable one is an error, not empty. */
export function parseSentryAccountDocument(value: unknown): SentryAccountDocument {
  let parsed: unknown = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch {
      throw new Error('Invalid shared Sentry connection');
    }
  }
  if (!isRecord(parsed) || typeof parsed.account !== 'string' || parsed.account === '')
    throw new Error('Invalid shared Sentry connection');
  return {
    account: parsed.account,
    token: readSentryToken(parsed.token),
    scope: readSentryScope(parsed.scope),
  };
}

/** Serialize one Account document; the token stays inside it. */
export function serializeSentryAccountDocument(document: SentryAccountDocument): string {
  return JSON.stringify({ __version: 1, ...document });
}

/** One Account's non-secret summary. */
export function summarizeSentryAccount(document: SentryAccountDocument): SentryAccountSummary {
  return { account: document.account, configured: true, scope: document.scope };
}
