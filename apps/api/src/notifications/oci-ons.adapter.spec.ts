import { describe, expect, test } from 'bun:test';
import { generateKeyPairSync } from 'node:crypto';
import { HttpResponseError, type HttpClient } from '@nestjs/http-client';
import { CredentialAdapters } from '../credentials/credential-adapters';
import { CredentialStore } from '../credentials/credential-store';
import type { StoredCredentialAdapter } from '../credentials/credentials';
import { OciOnsNotificationAdapter, signRequest } from './oci-ons.adapter';

/** A throwaway RSA key pair: the private key signs the OCI request. */
const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

const REQUIRED = [
  'oracleOcid',
  'oracleUserOcid',
  'oracleFingerprint',
  'oraclePrivateKey',
  'oracleRegion',
  'oracleOnsTopicId',
] as const;

/** A Credential adapter for OCI backed by the given field values. */
function credentials(values: Record<string, string>): CredentialAdapters {
  const stored: StoredCredentialAdapter = {
    provider: 'oracle-cloud',
    fields: { notifications: [...REQUIRED] },
  };
  const store = new CredentialStore('/nonexistent/control-credentials.json');
  store.get = (_provider, _feature, fields) =>
    Object.fromEntries(
      fields.filter((field) => values[field]).map((field) => [field, values[field]]),
    );
  return new CredentialAdapters(store, [stored]);
}

const FULL = {
  oracleOcid: 'ocid1.tenancy.oc1..example',
  oracleUserOcid: 'ocid1.user.oc1..example',
  oracleFingerprint: 'aa:bb:cc:dd:ee:ff:00:11:22:33:44:55:66:77:88:99',
  oraclePrivateKey: privateKey,
  oracleRegion: 'us-ashburn-1',
  oracleOnsTopicId: 'ocid1.onstopic.oc1.iad.aaaaaaa',
};

type Sent = { url: string; headers: Record<string, string>; body: string };

/** A fake HttpClient.post that records the request and answers a JSON body. */
function fakeHttp(answer: { data?: unknown; status?: number } = { data: { messageId: 'ons-1' } }) {
  const sent: Sent[] = [];
  const http = {
    post: async (url: string, options: { headers?: Record<string, string>; body?: string }) => {
      sent.push({ url, headers: options.headers ?? {}, body: options.body ?? '' });
      if (answer.status !== undefined) {
        throw new HttpResponseError({
          method: 'POST',
          url,
          status: answer.status,
          statusText: 'Too Many Requests',
          body: answer.data,
        });
      }
      return { status: 200, statusText: 'OK', ok: true, data: answer.data };
    },
  };
  return { http: http as never, sent };
}

describe('OciOnsNotificationAdapter', () => {
  test('checks the configured topic with a signed read', async () => {
    const http = {
      get: async (url: string, options: { headers: Record<string, string> }) => {
        expect(url).toEndWith(`/20181201/topics/${FULL.oracleOnsTopicId}`);
        expect(options.headers.authorization).toContain('headers="(request-target) host date"');
        return { data: { topicId: FULL.oracleOnsTopicId, name: 'Fixture' } };
      },
    } as unknown as HttpClient;
    const adapter = new OciOnsNotificationAdapter(credentials(FULL), http);
    expect(await adapter.inventory()).toMatchObject({
      resources: [{ id: FULL.oracleOnsTopicId, kind: 'notification-topic' }],
    });
  });

  test('publishes to the ONS topic and returns the message id', async () => {
    const { http, sent } = fakeHttp();
    const adapter = new OciOnsNotificationAdapter(credentials(FULL), http);

    expect(adapter.provider).toBe('oracle-cloud');
    expect(adapter.capability).toBe('notifications');
    expect(adapter.isConfigured()).toBe(true);
    expect(await adapter.send({ message: 'deploy finished' })).toEqual({ delivery: 'ons-1' });

    expect(sent).toHaveLength(1);
    expect(sent[0].url).toBe(
      `https://notification.us-ashburn-1.oci.oraclecloud.com/20181201/topics/${encodeURIComponent(FULL.oracleOnsTopicId)}/messages`,
    );
    expect(sent[0].headers.authorization).toMatch(/^Signature version="1",keyId="/);
    expect(JSON.parse(sent[0].body)).toEqual({
      title: 'Control center notification',
      body: 'deploy finished',
    });
  });

  test('is unconfigured without Credentials and send() names a missing field', async () => {
    const { http } = fakeHttp();
    const adapter = new OciOnsNotificationAdapter(
      credentials({ oracleRegion: 'us-ashburn-1' }),
      http,
    );

    expect(adapter.isConfigured()).toBe(false);
    await expect(adapter.send({ message: 'hello' })).rejects.toThrow(/is not configured/);
  });

  test('does not publish when the account topic differs from the operator selection', async () => {
    const { http, sent } = fakeHttp();
    const adapter = new OciOnsNotificationAdapter(credentials(FULL), http);
    await expect(
      adapter.send({ message: 'fixture', oracleTopicId: 'ocid1.onstopic.oc1..previous' }),
    ).rejects.toThrow('topic changed');
    expect(sent).toHaveLength(0);
  });

  test('a topic id that is not a required field is a send-time error naming it', async () => {
    const { http, sent } = fakeHttp();
    const { oracleOnsTopicId: _topic, ...withoutTopic } = FULL;
    const adapter = new OciOnsNotificationAdapter(credentials(withoutTopic), http);

    await expect(adapter.send({ message: 'hello' })).rejects.toThrow(/missing oracleOnsTopicId/);
    expect(sent).toEqual([]);
  });

  test('a Provider error keeps its 429 status so the router treats it as quota', async () => {
    const { http } = fakeHttp({ status: 429, data: { message: 'Too many requests' } });
    const adapter = new OciOnsNotificationAdapter(credentials(FULL), http);

    const error = await adapter.send({ message: 'hello' }).catch((caught: unknown) => caught);
    expect((error as { status?: number }).status).toBe(429);
  });

  test('an answer without a messageId surfaces the body instead of a success', async () => {
    const { http } = fakeHttp({ data: { fault: 'topic not found' } });
    const adapter = new OciOnsNotificationAdapter(credentials(FULL), http);

    await expect(adapter.send({ message: 'hello' })).rejects.toThrow(
      /did not accept the message: .*topic not found/,
    );
  });
});

describe('signRequest', () => {
  test('signs the request headers with the OCI HTTP Signature scheme', () => {
    const { headers } = signRequest({
      method: 'POST',
      url: new URL(
        'https://notification.us-ashburn-1.oci.oraclecloud.com/20181201/topics/t/messages',
      ),
      body: '{"a":1}',
      keyId: 'tenancy/user/fingerprint',
      privateKey,
    });

    expect(headers.authorization).toContain('keyId="tenancy/user/fingerprint"');
    // (request-target) is signed but never sent, so it leads the signed list.
    expect(headers.authorization).toContain(
      'headers="(request-target) host date x-content-sha256 content-type content-length"',
    );
    expect(headers['x-content-sha256']).toBeString();
    expect(headers['content-length']).toBe('7');
  });
});
