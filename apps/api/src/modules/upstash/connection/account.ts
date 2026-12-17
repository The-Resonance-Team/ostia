import { isRecord } from '../../../record';
import {
  readUpstashApiKey,
  readUpstashDataToken,
  readUpstashEmail,
  readUpstashEndpoint,
  readUpstashScope,
  type UpstashScope,
} from './scope';

/** The Developer API credentials: Basic auth over email:key. */
export type UpstashManagement = {
  readonly email: string;
  readonly apiKey: string;
};

/** The Redis REST data-plane credentials: Bearer token at one Upstash host. */
export type UpstashData = {
  readonly endpoint: string;
  readonly token: string;
};

/** One Account's stored Upstash connection. Both planes stay separate. */
export type UpstashAccountDocument = {
  readonly account: string;
  readonly management: UpstashManagement;
  readonly data?: UpstashData;
  readonly scope: UpstashScope;
};

/** The Credential field holding one Account's Upstash connection document. */
export const UPSTASH_CONNECTION_FIELD = 'upstashConnection';

/** Parse one stored Account document; an unreadable one is an error, not empty. */
export function parseUpstashAccountDocument(value: unknown): UpstashAccountDocument {
  let parsed: unknown = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch {
      throw new Error('Invalid shared Upstash connection');
    }
  }
  if (!isRecord(parsed) || typeof parsed.account !== 'string' || parsed.account === '')
    throw new Error('Invalid shared Upstash connection');
  if (!isRecord(parsed.management)) throw new Error('Invalid shared Upstash connection');
  const management = {
    email: readUpstashEmail(parsed.management.email),
    apiKey: readUpstashApiKey(parsed.management.apiKey),
  };
  let data: UpstashData | undefined;
  if (parsed.data !== undefined) {
    if (!isRecord(parsed.data)) throw new Error('Invalid shared Upstash connection');
    data = {
      endpoint: readUpstashEndpoint(parsed.data.endpoint),
      token: readUpstashDataToken(parsed.data.token),
    };
  }
  return {
    account: parsed.account,
    management,
    ...(data === undefined ? {} : { data }),
    scope: readUpstashScope(parsed.scope),
  };
}

/** Serialize one Account document; keys and tokens stay inside it. */
export function serializeUpstashAccountDocument(document: UpstashAccountDocument): string {
  return JSON.stringify({ __version: 1, ...document });
}
