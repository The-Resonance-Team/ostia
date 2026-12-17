import type { ResendAccountSummary, ResendEnvelope } from '@ostia/contracts';
import { isRecord } from '../../../record';
import {
  readResendApiKey,
  readResendRecipients,
  readResendSubject,
  readResendAddress,
} from './envelope';

/** One Account's stored Resend connection: the key plus its optional envelope. */
export type ResendAccountDocument = {
  readonly account: string;
  readonly apiKey: string;
  readonly from?: string;
  readonly to?: readonly string[];
  readonly subject?: string;
};

/** The Credential field holding one Account's Resend connection document. */
export const RESEND_CONNECTION_FIELD = 'resendConnection';

/** Parse one stored Account document; an unreadable one is an error, not empty. */
export function parseResendAccountDocument(value: unknown): ResendAccountDocument {
  let parsed: unknown = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch {
      throw new Error('Invalid shared Resend connection');
    }
  }
  if (!isRecord(parsed) || typeof parsed.account !== 'string' || parsed.account === '')
    throw new Error('Invalid shared Resend connection');
  return {
    account: parsed.account,
    apiKey: readResendApiKey(parsed.apiKey),
    ...(parsed.from === undefined ? {} : { from: readResendAddress(parsed.from, 'sender') }),
    ...(parsed.to === undefined ? {} : { to: readResendRecipients(parsed.to) }),
    ...(readResendSubject(parsed.subject) === undefined
      ? {}
      : { subject: readResendSubject(parsed.subject) }),
  };
}

/** Serialize one Account document; the key stays inside it. */
export function serializeResendAccountDocument(document: ResendAccountDocument): string {
  return JSON.stringify({ __version: 1, ...document });
}

/** The envelope state of one Account; never the key. */
export function resendEnvelopeState(document: ResendAccountDocument): ResendEnvelope {
  return {
    fromConfigured: document.from !== undefined,
    toConfigured: (document.to?.length ?? 0) > 0,
    subjectConfigured: document.subject !== undefined,
  };
}

/** One Account's non-secret summary. */
export function summarizeResendAccount(document: ResendAccountDocument): ResendAccountSummary {
  return { account: document.account, configured: true, envelope: resendEnvelopeState(document) };
}
