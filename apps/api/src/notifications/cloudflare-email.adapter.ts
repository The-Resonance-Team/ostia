import { Injectable } from '@nestjs/common';
import { HttpClient } from '@nestjs/http-client';
import { CredentialAdapters } from '../credentials/credential-adapters';
import type { AccountName } from '../credentials/credentials';
import type { DeliveryResult, Notification, NotificationAdapter } from './notification';

/**
 * Sends a notification as email through a Cloudflare Email Worker.
 *
 * Credentials (Capability `notifications`): `cloudflareApiToken`,
 * `cloudflareEmailEndpoint` (the Worker URL), `cloudflareFrom` and
 * `cloudflareTo`. The Worker owns the actual Email Routing binding -
 * Cloudflare Email Routing needs a verified destination and a zone, so the
 * control center only authenticates to the Worker with the API token.
 *
 * The endpoint and envelope have no defaults: an email that cannot say where
 * to send it must fail with a named field, not post to a guessed host.
 */
@Injectable()
export class CloudflareEmailNotificationAdapter implements NotificationAdapter {
  readonly provider = 'cloudflare' as const;
  readonly capability = 'notifications' as const;

  constructor(
    private readonly credentials: CredentialAdapters,
    private readonly http: HttpClient,
  ) {}

  isConfigured(account?: AccountName): boolean {
    return this.credentials.isConfigured(this.provider, this.capability, account);
  }

  async send(notification: Notification, account?: AccountName): Promise<DeliveryResult> {
    const credentials = this.credentials.get(this.provider, this.capability, account);
    const endpoint = credentials.cloudflareEmailEndpoint;
    const from = credentials.cloudflareFrom;
    const to = credentials.cloudflareTo;
    const missing = [
      endpoint ? undefined : 'cloudflareEmailEndpoint',
      from ? undefined : 'cloudflareFrom',
      to ? undefined : 'cloudflareTo',
    ].filter((field): field is string => field !== undefined);
    if (endpoint === undefined || from === undefined || to === undefined) {
      throw new Error(
        `${this.provider} is not configured for "${this.capability}": missing ${missing.join(', ')}`,
      );
    }

    // Hosted deployments must not be turned into an open proxy: the endpoint
    // is operator-controlled, so reject a non-HTTPS or credential-bearing URL
    // and any origin other than the configured one.
    if (process.env.VERCEL === '1') {
      const destination = new URL(endpoint);
      const allowedOrigin = process.env.CONTROL_EMAIL_ALLOWED_ORIGIN;
      if (
        destination.protocol !== 'https:' ||
        (allowedOrigin !== undefined && destination.origin !== allowedOrigin) ||
        destination.username ||
        destination.password
      ) {
        throw new Error('The email endpoint is outside the configured origin');
      }
    }

    const response = await this.http.post<{ id?: string }>(endpoint, {
      headers: { authorization: `Bearer ${credentials.cloudflareApiToken}` },
      json: {
        from,
        to,
        subject: 'Control center notification',
        text: notification.message,
      },
    });
    return { delivery: deliveryOf(response.data) };
  }
}

/**
 * The Worker's own id for the accepted email.
 *
 * Only an id proves the email was handed on; any other answer is surfaced as
 * the response body so the caller sees what the Worker said instead of a
 * success it did not get.
 */
function deliveryOf(data: unknown): string {
  if (typeof data === 'object' && data !== null) {
    const { id } = data as { id?: unknown };
    if (typeof id === 'string' && id !== '') return id;
  }
  throw new Error(
    `The Cloudflare Email Worker did not accept the message: ${JSON.stringify(data) ?? 'no body'}`,
  );
}
