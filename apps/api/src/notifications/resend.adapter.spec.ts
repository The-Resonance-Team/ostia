import { describe, expect, test } from 'bun:test';
import { HttpResponseError } from '@nestjs/http-client';
import { CredentialAdapters } from '../credentials/credential-adapters';
import { CredentialStore } from '../credentials/credential-store';
import type { StoredCredentialAdapter } from '../credentials/credentials';
import { ResendNotificationAdapter, RESEND_API_URL } from './resend.adapter';

/** A Credential adapter for Resend backed by the given field values. */
function credentials(values: Record<string, string>): CredentialAdapters {
  const stored: StoredCredentialAdapter = {
    provider: 'resend',
    fields: { notifications: ['resendApiKey'] },
    optionalFields: { notifications: ['resendFrom', 'resendTo', 'resendSubject'] },
  };
  // The store reads the Credentials file; a fake get() keeps the test to the
  // values under test, exactly like the file would resolve them.
  const store = new CredentialStore('/nonexistent/control-credentials.json');
  store.get = (_provider, _feature, fields) =>
    Object.fromEntries(
      fields.filter((field) => values[field]).map((field) => [field, values[field]]),
    );
  return new CredentialAdapters(store, [stored]);
}

type Sent = {
  url: string;
  authorization: string | null;
  body: unknown;
  contentType: string | null;
};

/** A fake HttpClient.post that records the request and answers a JSON body. */
function fakeHttp(answer: { data?: unknown; status?: number } = { data: { id: 'email-1' } }) {
  const sent: Sent[] = [];
  const http = {
    post: async (url: string, options: { headers?: Record<string, string>; json?: unknown }) => {
      sent.push({
        url,
        authorization: options.headers?.authorization ?? null,
        body: options.json,
        contentType: 'application/json',
      });
      if (answer.status !== undefined) {
        throw new HttpResponseError({
          method: 'POST',
          url,
          status: answer.status,
          statusText: 'Unprocessable Entity',
          body: answer.data,
        });
      }
      return { status: 200, statusText: 'OK', ok: true, data: answer.data };
    },
  };
  return { http: http as never, sent };
}

const FULL = {
  resendApiKey: 're_fake_key',
  resendFrom: 'Control <control@example.dev>',
  resendTo: 'ops@example.dev, oncall@example.dev',
  resendSubject: 'Deploy finished',
};

describe('ResendNotificationAdapter', () => {
  test('sends one email through POST /emails and returns the Resend id', async () => {
    const { http, sent } = fakeHttp();
    const adapter = new ResendNotificationAdapter(credentials(FULL), http);

    expect(adapter.provider).toBe('resend');
    expect(adapter.capability).toBe('notifications');
    expect(adapter.isConfigured()).toBe(true);
    expect(await adapter.send({ message: 'deploy finished' })).toEqual({ delivery: 'email-1' });
    expect(sent).toEqual([
      {
        url: RESEND_API_URL,
        authorization: 'Bearer re_fake_key',
        contentType: 'application/json',
        body: {
          from: 'Control <control@example.dev>',
          to: ['ops@example.dev', 'oncall@example.dev'],
          subject: 'Deploy finished',
          text: 'deploy finished',
        },
      },
    ]);
    expect(RESEND_API_URL).toBe('https://api.resend.com/emails');
  });

  test('the subject falls back to a default when resendSubject is absent', async () => {
    const { http, sent } = fakeHttp();
    const { resendSubject: _subject, ...withoutSubject } = FULL;
    const adapter = new ResendNotificationAdapter(credentials(withoutSubject), http);

    await adapter.send({ message: 'hello' });

    expect((sent[0].body as { subject: string }).subject).toBe('Control center notification');
  });

  test('a missing API key is unconfigured and send() names the field, not a value', async () => {
    const { http } = fakeHttp();
    const adapter = new ResendNotificationAdapter(
      credentials({ resendFrom: 'a@b.c', resendTo: 'd@e.f' }),
      http,
    );

    expect(adapter.isConfigured()).toBe(false);
    await expect(adapter.send({ message: 'hello' })).rejects.toThrow(
      /resend is not configured for "notifications": missing resendApiKey/,
    );
  });

  test('a missing envelope is a send-time error naming from and to, never a fake send', async () => {
    const { http, sent } = fakeHttp();
    const adapter = new ResendNotificationAdapter(
      credentials({ resendApiKey: 're_fake_key' }),
      http,
    );

    // Only the API key gates isConfigured: the envelope is a send-time need.
    expect(adapter.isConfigured()).toBe(true);
    await expect(adapter.send({ message: 'hello' })).rejects.toThrow(
      /resend is not configured for "notifications": missing resendFrom, resendTo/,
    );
    expect(sent).toEqual([]);
  });

  test('a Resend error surfaces the status and the message', async () => {
    const { http } = fakeHttp({
      status: 422,
      data: {
        statusCode: 422,
        name: 'validation_error',
        message: 'The from domain is not verified',
      },
    });
    const adapter = new ResendNotificationAdapter(credentials(FULL), http);

    await expect(adapter.send({ message: 'hello' })).rejects.toThrow(
      /Resend email failed with 422 Unprocessable Entity: The from domain is not verified/,
    );
  });

  test('a rate-limit answer keeps its 429 status so the router treats it as quota', async () => {
    const { http } = fakeHttp({ status: 429, data: { message: 'Too many requests' } });
    const adapter = new ResendNotificationAdapter(credentials(FULL), http);

    const error = await adapter.send({ message: 'hello' }).catch((caught: unknown) => caught);
    expect((error as { status?: number }).status).toBe(429);
    expect((error as Error).message).toMatch(/429/);
  });
});
