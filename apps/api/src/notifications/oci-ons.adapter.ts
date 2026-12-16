import { createHash, createSign } from 'node:crypto';
import { HttpClient } from '@nestjs/http-client';
import { ociSignature } from '../capabilities/oci-signature';
import type { InventoryReport } from '../providers/capability-adapter';
import { CredentialAdapters } from '../credentials/credential-adapters';
import type { AccountName } from '../credentials/credentials';
import type { DeliveryResult, Notification, NotificationAdapter } from './notification';

/**
 * Publishes a notification to an OCI Notifications (ONS) topic.
 *
 * The topic's email subscription (infra/oracle-cloud/platform/budget.tf) is
 * what turns the publish into a delivered message. Credentials (Capability
 * `notifications`): `oracleOcid` (tenancy), `oracleUserOcid`,
 * `oracleFingerprint`, `oraclePrivateKey`, `oracleRegion` and
 * `oracleOnsTopicId`. OCI authenticates every request with an HTTP Signature
 * over the request headers, signed with the API key's RSA private key.
 */
export class OciOnsNotificationAdapter implements NotificationAdapter {
  readonly provider = 'oracle-cloud' as const;
  readonly capability = 'notifications' as const;

  constructor(
    private readonly credentials: CredentialAdapters,
    private readonly http: HttpClient,
  ) {}

  isConfigured(account?: AccountName): boolean {
    return this.credentials.isConfigured(this.provider, this.capability, account);
  }

  async inventory(account?: AccountName): Promise<InventoryReport> {
    const credentials = this.credentials.get(this.provider, this.capability, account);
    const region = credentials.oracleRegion;
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)+$/u.test(region)) throw new Error('Invalid OCI region');
    const id = credentials.oracleOnsTopicId;
    const url = new URL(
      `https://notification.${region}.oci.oraclecloud.com/20181201/topics/${encodeURIComponent(id)}`,
    );
    const { data } = await this.http.get<{ topicId?: string; name?: string }>(url.toString(), {
      headers: ociSignature({
        method: 'GET',
        url,
        credentials: {
          oracleOcid: credentials.oracleOcid,
          oracleUserOcid: credentials.oracleUserOcid,
          oracleFingerprint: credentials.oracleFingerprint,
          oraclePrivateKey: credentials.oraclePrivateKey,
        },
      }),
    });
    if (data?.topicId !== id)
      throw new Error('OCI did not return the configured Notifications topic');
    return {
      resources: [{ id, name: data.name, kind: 'notification-topic' }],
      headroom: 'unknown',
    };
  }

  async send(notification: Notification, account?: AccountName): Promise<DeliveryResult> {
    const credentials = this.credentials.get(this.provider, this.capability, account);
    const region = credentials.oracleRegion;
    const topicId = credentials.oracleOnsTopicId;
    if (notification.oracleTopicId !== undefined && notification.oracleTopicId !== topicId)
      throw new Error('The OCI Notifications topic changed. Reload the service before sending.');
    const missing = [
      region ? undefined : 'oracleRegion',
      topicId ? undefined : 'oracleOnsTopicId',
    ].filter((field): field is string => field !== undefined);
    if (region === undefined || topicId === undefined) {
      throw new Error(
        `${this.provider} is not configured for "${this.capability}": missing ${missing.join(', ')}`,
      );
    }
    // The region becomes a host name of the OCI endpoint: in a hosted
    // deployment it must be a plain OCI region, not an attacker-chosen host.
    if (process.env.VERCEL === '1' && !/^[a-z0-9]+(?:-[a-z0-9]+)+$/u.test(region)) {
      throw new Error('Invalid OCI region');
    }
    const url = new URL(
      `https://notification.${region}.oci.oraclecloud.com/20181201/topics/${encodeURIComponent(topicId)}/messages`,
    );
    const body = JSON.stringify({
      title: 'Control center notification',
      body: notification.message,
    });
    const signed = signRequest({
      method: 'POST',
      url,
      body,
      keyId: `${credentials.oracleOcid}/${credentials.oracleUserOcid}/${credentials.oracleFingerprint}`,
      privateKey: credentials.oraclePrivateKey.replace(/\\n/gu, '\n'),
    });

    // A non-2xx answer throws an `HttpStatusError` that carries the status,
    // so the router can tell a quota failure (429) from any other one.
    const response = await this.http.post<{ messageId?: string } | undefined>(url.toString(), {
      headers: signed.headers,
      body,
    });
    return { delivery: deliveryOf(response.data) };
  }
}

/**
 * ONS's own id for the published message.
 *
 * Only a messageId proves the publish happened; any other answer is
 * surfaced as the response body instead of a success it did not get.
 */
function deliveryOf(data: unknown): string {
  if (typeof data === 'object' && data !== null) {
    const { messageId } = data as { messageId?: unknown };
    if (typeof messageId === 'string' && messageId !== '') return messageId;
  }
  throw new Error(
    `OCI Notifications did not accept the message: ${JSON.stringify(data) ?? 'no body'}`,
  );
}

type SignedRequest = {
  method: string;
  url: URL;
  body: string;
  keyId: string;
  privateKey: string;
};

/**
 * The OCI HTTP Signature headers for one request:
 * `(request-target) host date x-content-sha256 content-type content-length`.
 */
export function signRequest({ method, url, body, keyId, privateKey }: SignedRequest): {
  headers: Record<string, string>;
} {
  const contentSha256 = createHash('sha256').update(body).digest('base64');
  const headers: Record<string, string> = {
    '(request-target)': `${method.toLowerCase()} ${url.pathname}`,
    host: url.host,
    date: new Date().toUTCString(),
    'x-content-sha256': contentSha256,
    'content-type': 'application/json',
    'content-length': String(Buffer.byteLength(body)),
  };
  const signedHeaders = Object.keys(headers);
  const signingString = signedHeaders.map((header) => `${header}: ${headers[header]}`).join('\n');
  const signature = createSign('RSA-SHA256').update(signingString).sign(privateKey, 'base64');

  const authorization =
    `Signature version="1",keyId="${keyId}",algorithm="rsa-sha256",` +
    `headers="${signedHeaders.join(' ')}",signature="${signature}"`;

  const wireHeaders = { ...headers };
  delete wireHeaders['(request-target)'];
  return { headers: { ...wireHeaders, authorization } };
}
