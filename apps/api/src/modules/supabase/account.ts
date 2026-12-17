import type { SupabaseAccountSummary, SupabaseScope } from '@ostia/contracts';
import { isRecord } from '../../record';
import { readSupabaseAccessToken, readSupabaseScope, readSupabaseStorageServiceKey } from './scope';

/** One Account's stored Supabase connection. */
export type SupabaseAccountDocument = {
  readonly account: string;
  readonly accessToken: string;
  /** The optional storage data-plane key; a separate credential plane. */
  readonly storageServiceKey?: string;
  readonly scope: SupabaseScope;
};

/** The Credential field holding one Account's Supabase connection document. */
export const SUPABASE_CONNECTION_FIELD = 'supabaseConnection';

/** Parse one stored Account document; an unreadable one is an error, not empty. */
export function parseSupabaseAccountDocument(value: unknown): SupabaseAccountDocument {
  let parsed: unknown = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch {
      throw new Error('Invalid shared Supabase connection');
    }
  }
  if (!isRecord(parsed) || typeof parsed.account !== 'string' || parsed.account === '')
    throw new Error('Invalid shared Supabase connection');
  const storageServiceKey = readSupabaseStorageServiceKey(parsed.storageServiceKey);
  return {
    account: parsed.account,
    accessToken: readSupabaseAccessToken(parsed.accessToken),
    ...(storageServiceKey === undefined ? {} : { storageServiceKey }),
    scope: readSupabaseScope(parsed.scope),
  };
}

/** Serialize one Account document; the token and key stay inside it. */
export function serializeSupabaseAccountDocument(document: SupabaseAccountDocument): string {
  return JSON.stringify({ __version: 1, ...document });
}

/** One Account's non-secret summary. */
export function summarizeSupabaseAccount(
  document: SupabaseAccountDocument,
): SupabaseAccountSummary {
  return {
    account: document.account,
    configured: true,
    scope: document.scope,
    storage: { configured: document.storageServiceKey !== undefined },
  };
}
