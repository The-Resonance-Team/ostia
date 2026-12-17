import type { AwsAccountSummary, AwsScope } from '@ostia/contracts';
import { isRecord } from '../../record';
import {
  readAwsAccessKeyId,
  readAwsScope,
  readAwsSecretAccessKey,
  readAwsSessionToken,
} from './scope';

/** One Account's stored AWS connection: the key pair and its region scope. */
export type AwsAccountDocument = {
  readonly account: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  readonly sessionToken?: string;
  readonly scope: AwsScope;
};

/** The Credential field holding one Account's AWS connection document. */
export const AWS_CONNECTION_FIELD = 'awsConnection';

/** Parse one stored Account document; an unreadable one is an error, not empty. */
export function parseAwsAccountDocument(value: unknown): AwsAccountDocument {
  let parsed: unknown = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch {
      throw new Error('Invalid shared AWS connection');
    }
  }
  if (!isRecord(parsed) || typeof parsed.account !== 'string' || parsed.account === '')
    throw new Error('Invalid shared AWS connection');
  const sessionToken = readAwsSessionToken(parsed.sessionToken);
  return {
    account: parsed.account,
    accessKeyId: readAwsAccessKeyId(parsed.accessKeyId),
    secretAccessKey: readAwsSecretAccessKey(parsed.secretAccessKey),
    ...(sessionToken === undefined ? {} : { sessionToken }),
    scope: readAwsScope(parsed.scope),
  };
}

/** Serialize one Account document; the secret stays inside it. */
export function serializeAwsAccountDocument(document: AwsAccountDocument): string {
  return JSON.stringify({ __version: 1, ...document });
}

/** One Account's non-secret summary. */
export function summarizeAwsAccount(document: AwsAccountDocument): AwsAccountSummary {
  return { account: document.account, configured: true, scope: document.scope };
}
