import { describe, expect, test } from 'bun:test';
import { HttpResponseError } from '@nestjs/http-client';
import { CredentialAdapters } from '../credentials/credential-adapters';
import { CredentialStore } from '../credentials/credential-store';
import type { StoredCredentialAdapter } from '../credentials/credentials';
import { CloudflareEmailNotificationAdapter } from './cloudflare-email.adapter';

/** A Credential adapter for Cloudflare backed by the given field values. */
function credentials(values: Record<string, string>): CredentialAdapters {
  const stored: StoredCredentialAdapter = {
    provider: 'cloudflare',
    fields: { notifications: ['cloudflareApiToken'] },
    optionalFields: {
      notifications: ['cloudflareEmailEndpoint', 'cloudflareFrom', 'cloudflareTo'],
    },
  };
  const store = new CredentialStore('/nonexistent/control-credentials.json');
  store.get = (_provider, _feature, fields) =>
    Object.fromEntries(
      fields.filter((field) => values[field]).map((field) => [field, values[field]]),
    );
  return new CredentialAdapters(store, [stored]);
}

type Sent = { url: string; authorization: string | null; body: unknown };

/** A fake HttpClient.post that records the request and answers a JSON body. */
function fakeHttp(answer: { data?: unknown; status?: number } = { data: { id: 'email-1' } }) {
  const sent: Sent[] = [];
  const http = {
    post: async (url: string, options: { headers?: Record<string, string>; json?: unknown }) => {
      sent.push({ url, authorization: options.headers?.authorization ?? null, body: options.json });
      if (answer.status !== undefined) {
        throw new HttpResponseError({
          method: 'POST',
          url,
          status: answer.status,
          statusText: 'Internal Server Error',
          body: answer.data,
        });
      }
      return { status: 200, statusText: 'OK', ok: true, data: answer.data };
    },
  };
  return { http: http as never, sent };
}

const FULL = {
  cloudflareApiToken: 'cf_fake_token',
  cloudflareEmailEndpoint: 'https://control-email.example.workers.dev/notify',
  cloudflareFrom: 'control@example.dev',
  cloudflareTo: 'ops@example.dev',
};

describe('CloudflareEmailNotificationAdapter', () => {
  test('posts the email to the Worker and returns its id', async () => {
    const { http, sent } = fakeHttp();
    const adapter = new CloudflareEmailNotificationAdapter(credentials(FULL), http);

    expect(adapter.provider).toBe('cloudflare');
    expect(adapter.capability).toBe('notifications');
    expect(adapter.isConfigured()).toBe(true);
    expect(await adapter.send({ message: 'deploy finished' })).toEqual({ delivery: 'email-1' });
    expect(sent).toEqual([
      {
        url: FULL.cloudflareEmailEndpoint,
        authorization: 'Bearer cf_fake_token',
        body: {
          from: FULL.cloudflareFrom,
          to: FULL.cloudflareTo,
          subject: 'Control center notification',
          text: 'deploy finished',
        },
      },
    ]);
  });

  test('is unconfigured without the API token and send() names the field', async () => {
    const { http, sent } = fakeHttp();
    const { cloudflareApiToken: _token, ...withoutToken } = FULL;
    const adapter = new CloudflareEmailNotificationAdapter(credentials(withoutToken), http);

    expect(adapter.isConfigured()).toBe(false);
    await expect(adapter.send({ message: 'hello' })).rejects.toThrow(
      /cloudflare is not configured for "notifications": missing cloudflareApiToken/,
    );
    expect(sent).toEqual([]);
  });

  test('requires the endpoint and the envelope instead of guessing a host', async () => {
    const { http, sent } = fakeHttp();
    const adapter = new CloudflareEmailNotificationAdapter(
      credentials({ cloudflareApiToken: 'cf_fake_token' }),
      http,
    );

    await expect(adapter.send({ message: 'hello' })).rejects.toThrow(
      /missing cloudflareEmailEndpoint, cloudflareFrom, cloudflareTo/,
    );
    expect(sent).toEqual([]);
  });

  test('a Worker answer without an id surfaces the body instead of a success', async () => {
    const { http } = fakeHttp({ data: { error: 'email routing not configured' } });
    const adapter = new CloudflareEmailNotificationAdapter(credentials(FULL), http);

    await expect(adapter.send({ message: 'hello' })).rejects.toThrow(
      /did not accept the message: .*email routing not configured/,
    );
  });

  test('a Worker error surfaces its status', async () => {
    const { http } = fakeHttp({ status: 502, data: { error: 'upstream failed' } });
    const adapter = new CloudflareEmailNotificationAdapter(credentials(FULL), http);

    const error = await adapter.send({ message: 'hello' }).catch((caught: unknown) => caught);
    expect((error as { status?: number }).status).toBe(502);
  });
});
