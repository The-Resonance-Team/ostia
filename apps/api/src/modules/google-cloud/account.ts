import type { GoogleCloudAccountSummary, GoogleCloudScope } from '@ostia/contracts';
import { isRecord } from '../../record';
import { readGoogleCloudScope, readGoogleServiceAccountKey } from './scope';

/** One Account's stored Google Cloud connection: the service account key and scope. */
export type GoogleCloudAccountDocument = {
  readonly account: string;
  readonly serviceAccountKey: string;
  readonly scope: GoogleCloudScope;
};

/** The Credential field holding one Account's Google Cloud connection document. */
export const GOOGLE_CLOUD_CONNECTION_FIELD = 'googleCloudConnection';

/** Parse one stored Account document; an unreadable one is an error, not empty. */
export function parseGoogleCloudAccountDocument(value: unknown): GoogleCloudAccountDocument {
  let parsed: unknown = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch {
      throw new Error('Invalid shared Google Cloud connection');
    }
  }
  if (!isRecord(parsed) || typeof parsed.account !== 'string' || parsed.account === '')
    throw new Error('Invalid shared Google Cloud connection');
  return {
    account: parsed.account,
    serviceAccountKey: readGoogleServiceAccountKey(parsed.serviceAccountKey),
    scope: readGoogleCloudScope(parsed.scope),
  };
}

/** Serialize one Account document; the key stays inside it. */
export function serializeGoogleCloudAccountDocument(document: GoogleCloudAccountDocument): string {
  return JSON.stringify({ __version: 1, ...document });
}

/** One Account's non-secret summary. */
export function summarizeGoogleCloudAccount(
  document: GoogleCloudAccountDocument,
): GoogleCloudAccountSummary {
  return { account: document.account, configured: true, scope: document.scope };
}
