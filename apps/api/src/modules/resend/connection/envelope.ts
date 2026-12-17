import { ResendConnectionError } from './errors';

/** The subject when none is configured, matching Hub's behavior. */
export const RESEND_DEFAULT_SUBJECT = 'Control center notification';

/** The most recipients one envelope may name. */
export const RESEND_MAX_RECIPIENTS = 50;

/** A Resend API key; never echoed by a summary. */
export function readResendApiKey(value: unknown): string {
  if (typeof value !== 'string' || value.trim().length < 8 || value.trim().length > 512)
    throw new ResendConnectionError('Enter the Resend API key.');
  return value.trim();
}

/**
 * One address, kept visible: the envelope is configuration, not a secret.
 *
 * A display name is allowed in the sender form Resend accepts,
 * `Name <address>`; the address inside it is what must be valid.
 */
export function readResendAddress(value: unknown, field: string): string {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  const address = /<([^<>]+)>$/u.exec(trimmed)?.[1]?.trim() ?? trimmed;
  if (trimmed === '' || trimmed.length > 320 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/u.test(address))
    throw new ResendConnectionError(`Enter a valid ${field} address.`);
  return trimmed;
}

/**
 * A recipient list: comma separated from the form, or the stored array,
 * trimmed, de-duplicated and at most 50.
 */
export function readResendRecipients(value: unknown): string[] {
  const entries: readonly unknown[] =
    typeof value === 'string'
      ? value.split(',')
      : Array.isArray(value)
        ? value
        : (() => {
            throw new ResendConnectionError('Enter at least one recipient.');
          })();
  const raw: string[] = [];
  for (const entry of entries) {
    if (typeof entry !== 'string') throw new ResendConnectionError('Enter at least one recipient.');
    raw.push(entry);
  }
  const addresses = [...new Set(raw.map((address) => address.trim()))].filter(
    (address) => address !== '',
  );
  if (addresses.length === 0) throw new ResendConnectionError('Enter at least one recipient.');
  if (addresses.length > RESEND_MAX_RECIPIENTS)
    throw new ResendConnectionError(`Use at most ${RESEND_MAX_RECIPIENTS} recipients.`);
  return addresses.map((address) => readResendAddress(address, 'recipient'));
}

/** An optional subject with a length cap. */
export function readResendSubject(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' || value.length > 200)
    throw new ResendConnectionError('Enter a subject up to 200 characters.');
  return value;
}

/** The complete envelope one send needs. */
export type ResendSendEnvelope = {
  readonly from: string;
  readonly to: readonly string[];
  readonly subject: string;
};

export type ResendEnvelopeFields = {
  readonly from?: unknown;
  readonly to?: unknown;
  readonly subject?: unknown;
};

/**
 * The send envelope, or the fields it is missing.
 *
 * Only the API key gates the connection; the envelope is a send-time
 * requirement, so this names the missing fields instead of pretending the
 * Provider is unconfigured.
 */
export function resendEnvelope(fields: ResendEnvelopeFields): ResendSendEnvelope {
  const missing = [
    fields.from === undefined || fields.from === '' ? 'resendFrom' : undefined,
    fields.to === undefined || fields.to === '' ? 'resendTo' : undefined,
  ].filter((field): field is string => field !== undefined);
  if (missing.length)
    throw new ResendConnectionError(
      `resend is not configured for "notifications": missing ${missing.join(', ')}`,
    );
  const subject = readResendSubject(fields.subject);
  return {
    from: readResendAddress(fields.from, 'sender'),
    to: readResendRecipients(fields.to),
    subject: subject ?? RESEND_DEFAULT_SUBJECT,
  };
}
