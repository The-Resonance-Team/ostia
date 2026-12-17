import type { TursoAccountSummary, TursoScope } from '@ostia/contracts';
import { isRecord } from '../../record';
import { readTursoApiToken, readTursoScope } from './scope';

/** One Account's stored Turso connection: the platform token and its scope. */
export type TursoAccountDocument = {
  readonly account: string;
  readonly apiToken: string;
  readonly scope: TursoScope;
};

/** The Credential field holding one Account's Turso connection document. */
export const TURSO_CONNECTION_FIELD = 'tursoConnection';

/** Parse one stored Account document; an unreadable one is an error, not empty. */
export function parseTursoAccountDocument(value: unknown): TursoAccountDocument {
  let parsed: unknown = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch {
      throw new Error('Invalid shared Turso connection');
    }
  }
  if (!isRecord(parsed) || typeof parsed.account !== 'string' || parsed.account === '')
    throw new Error('Invalid shared Turso connection');
  return {
    account: parsed.account,
    apiToken: readTursoApiToken(parsed.apiToken),
    scope: readTursoScope(parsed.scope),
  };
}

/** Serialize one Account document; the token stays inside it. */
export function serializeTursoAccountDocument(document: TursoAccountDocument): string {
  return JSON.stringify({ __version: 1, ...document });
}

/** One Account's non-secret summary. */
export function summarizeTursoAccount(document: TursoAccountDocument): TursoAccountSummary {
  return { account: document.account, configured: true, scope: document.scope };
}
