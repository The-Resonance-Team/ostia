import { Injectable } from '@nestjs/common';
import { HttpClient, HttpResponseError } from '@nestjs/http-client';
import { jsonResult } from '../capabilities/http';
import { inventoryMetadata } from '../capabilities/inventory-metadata';
import type { InventoryReport } from '../providers/capability-adapter';
import { CredentialAdapters } from '../credentials/credential-adapters';
import type { AccountName } from '../credentials/credentials';
import type { DeliveryResult, Notification, NotificationAdapter } from './notification';

/** Resend's send endpoint (Bearer API key). */
export const RESEND_API_URL = 'https://api.resend.com/emails';

/** The subject when `resendSubject` is not configured. */
type ResendDomain = {
  id: string;
  name: string;
  created_at?: string;
  status?: string;
  region?: string;
  open_tracking?: boolean;
  click_tracking?: boolean;
  capabilities?: { sending?: string; receiving?: string };
};

const DEFAULT_SUBJECT = 'Control center notification';

/**
 * A Resend API error: the HTTP status plus the Provider's own message.
 *
 * The status stays on the error so the router can tell a quota failure (429)
 * from any other one, like it does for the raw `HttpResponseError`.
 */
export class ResendError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ResendError';
  }
}

/**
 * Sends a notification as email through Resend.
 *
 * Credentials (Capability `notifications`): `resendApiKey` (required),
 * `resendFrom` and `resendTo` (required to send), and `resendSubject`
 * (optional, with a default). Only the API key gates `isConfigured`: the
 * envelope is a send-time requirement, so `send()` names the missing fields
 * instead of pretending the Provider is unconfigured.
 * https://resend.com/docs/api-reference/emails/send-email
 */
@Injectable()
export class ResendNotificationAdapter implements NotificationAdapter {
  readonly provider = 'resend' as const;
  readonly capability = 'notifications' as const;

  constructor(
    private readonly credentials: CredentialAdapters,
    private readonly http: HttpClient,
  ) {}

  isConfigured(account?: AccountName): boolean {
    return this.credentials.isConfigured(this.provider, this.capability, account);
  }

  async inventory(account?: AccountName): Promise<InventoryReport> {
    const { resendApiKey } = this.credentials.get(this.provider, this.capability, account);
    const response = await fetch('https://api.resend.com/domains', {
      headers: { authorization: `Bearer ${resendApiKey}` },
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
    const { data } = await jsonResult<{ data: ResendDomain[] }>(response, 'Resend domains');
    return {
      resources: data.map((domain) => ({
        id: domain.id,
        name: domain.name,
        kind: 'resend-domain',
        consoleUrl: `https://resend.com/domains/${encodeURIComponent(domain.id)}`,
        ...inventoryMetadata({
          Status: domain.status,
          Region: domain.region,
          Created: domain.created_at,
          'Open tracking': domain.open_tracking,
          'Click tracking': domain.click_tracking,
          Sending: domain.capabilities?.sending,
          Receiving: domain.capabilities?.receiving,
        }),
      })),
      headroom: 'unknown',
    };
  }

  async send(notification: Notification, account?: AccountName): Promise<DeliveryResult> {
    const credentials = this.credentials.get(this.provider, this.capability, account);
    const from = credentials.resendFrom;
    const to = credentials.resendTo;
    if (!from || !to) {
      const missing = [from ? undefined : 'resendFrom', to ? undefined : 'resendTo'].filter(
        (field): field is string => field !== undefined,
      );
      throw new Error(
        `${this.provider} is not configured for "${this.capability}": missing ${missing.join(', ')}`,
      );
    }

    try {
      const response = await this.http.post<{ id?: string }>(RESEND_API_URL, {
        headers: { authorization: `Bearer ${credentials.resendApiKey}` },
        json: {
          from,
          to: to.split(',').map((address) => address.trim()),
          subject: credentials.resendSubject ?? DEFAULT_SUBJECT,
          text: notification.message,
        },
      });
      return { delivery: response.data?.id ?? 'accepted' };
    } catch (error) {
      throw toResendError(error);
    }
  }
}

/** The Resend error with its status and the Provider's own message. */
function toResendError(error: unknown): Error {
  if (!(error instanceof HttpResponseError)) {
    return error instanceof Error ? error : new Error(String(error));
  }
  const body = error.body as { message?: unknown; error?: unknown } | undefined;
  const providerMessage =
    typeof body?.message === 'string'
      ? body.message
      : typeof body?.error === 'string'
        ? body.error
        : error.statusText;
  return new ResendError(
    error.status,
    `Resend email failed with ${error.status}${error.statusText ? ` ${error.statusText}` : ''}: ${providerMessage}`,
  );
}
