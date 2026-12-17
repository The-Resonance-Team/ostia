import type { AtlasAccountSummary, AtlasScope } from '@ostia/contracts';
import { isRecord } from '../../record';
import { readAtlasPrivateKey, readAtlasPublicKey, readAtlasScope } from './scope';

/** One Account's stored Atlas connection: the API key pair and its scope. */
export type AtlasAccountDocument = {
  readonly account: string;
  readonly publicKey: string;
  readonly privateKey: string;
  readonly scope: AtlasScope;
};

/** The Credential field holding one Account's Atlas connection document. */
export const ATLAS_CONNECTION_FIELD = 'mongodbAtlasConnection';

/** Parse one stored Account document; an unreadable one is an error, not empty. */
export function parseAtlasAccountDocument(value: unknown): AtlasAccountDocument {
  let parsed: unknown = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch {
      throw new Error('Invalid shared MongoDB Atlas connection');
    }
  }
  if (!isRecord(parsed) || typeof parsed.account !== 'string' || parsed.account === '')
    throw new Error('Invalid shared MongoDB Atlas connection');
  return {
    account: parsed.account,
    publicKey: readAtlasPublicKey(parsed.publicKey),
    privateKey: readAtlasPrivateKey(parsed.privateKey),
    scope: readAtlasScope(parsed.scope),
  };
}

/** Serialize one Account document; the private key stays inside it. */
export function serializeAtlasAccountDocument(document: AtlasAccountDocument): string {
  return JSON.stringify({ __version: 1, ...document });
}

/** One Account's non-secret summary. */
export function summarizeAtlasAccount(document: AtlasAccountDocument): AtlasAccountSummary {
  return { account: document.account, configured: true, scope: document.scope };
}
