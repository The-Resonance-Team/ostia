import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { HttpClient } from '@nestjs/http-client';
import { CredentialAdapters } from '../../src/credentials/credential-adapters';
import { CredentialStore } from '../../src/credentials/credential-store';
import type { StoredCredentialAdapter } from '../../src/credentials/credentials';
import { ResendError, ResendNotificationAdapter } from '../../src/notifications/resend.adapter';
import { serveEmulator, type EmulateServer } from '../support/emulate-server';

// Two Accounts of one Provider, each with its own Resend key and envelope.
type Table = Readonly<Record<string, Readonly<Record<string, string>>>>;

const TABLE: Table = {
  default: {
    resendApiKey: 're_default_key',
    resendFrom: 'Control <control@example.com>',
    resendTo: 'ops@example.com',
  },
  work: {
    resendApiKey: 're_work_key',
    resendFrom: 'Control <control@example.com>',
    resendTo: 'oncall@example.com, security@example.com',
    resendSubject: 'Work alert',
  },
};

/** The real CredentialAdapters over a table, so each Account resolves its own fields. */
function credentialAdapters(table: Table): CredentialAdapters {
  const store = new CredentialStore('/nonexistent/control-credentials.json');
  store.get = (_provider, _feature, fields, account = 'default') =>
    Object.fromEntries(
      fields
        .filter((field) => table[account]?.[field])
        .map((field) => [field, table[account][field]]),
    );
  const resend: StoredCredentialAdapter = {
    provider: 'resend',
    fields: { notifications: ['resendApiKey'] },
    optionalFields: { notifications: ['resendFrom', 'resendTo', 'resendSubject'] },
  };
  return new CredentialAdapters(store, [resend]);
}

describe('Resend contract (notification send → stored email)', () => {
  let emulator: EmulateServer;

  beforeAll(async () => {
    emulator = await serveEmulator({
      service: 'resend',
      origins: ['https://api.resend.com'],
    });
  });

  afterAll(async () => {
    await emulator.stop();
  });

  // Bun's fetch type carries a `preconnect` helper the rewriting fetch does not need.
  const http = (server: EmulateServer) =>
    new HttpClient({ fetch: server.fetch as unknown as typeof globalThis.fetch });

  const adapter = (server: EmulateServer = emulator) =>
    new ResendNotificationAdapter(credentialAdapters(TABLE), http(server));

  test.each(['default', 'work'] as const)(
    'account %s sends with its own key and the email is readable back',
    async (account) => {
      const sent = await adapter().send({ message: `hello from ${account}` }, account);
      expect(sent.delivery).toBeString();

      const stored = await fetch(`${emulator.origin}/emails/${sent.delivery}`);
      expect(stored.status).toBe(200);
      const email = (await stored.json()) as {
        from: string;
        to: string[];
        subject: string;
        text: string;
      };
      expect(email.from).toBe(TABLE[account].resendFrom);
      expect(email.to).toEqual(TABLE[account].resendTo.split(',').map((address) => address.trim()));
      expect(email.text).toBe(`hello from ${account}`);
      expect(email.subject).toBe(TABLE[account].resendSubject ?? 'Control center notification');

      // Resend keys no data per token, so the request proves whose key was used.
      expect(emulator.requests.at(-1)).toMatchObject({
        method: 'POST',
        path: '/emails',
        authorization: `Bearer ${TABLE[account].resendApiKey}`,
      });
    },
  );

  test('a recipient the emulator disallows is a 403 validation error', async () => {
    // The allowlist is seed-only, so this test starts its own emulator.
    const restricted = await serveEmulator({
      service: 'resend',
      origins: ['https://api.resend.com'],
      seed: { resend: { allowlist: ['ops@example.com'] } },
    });
    try {
      const error = await adapter(restricted)
        .send({ message: 'hello' }, 'work')
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(ResendError);
      expect((error as ResendError).status).toBe(403);
      expect((error as Error).message).toMatch(/403.*not in the allowlist/u);

      // The allowed Account still sends through the same emulator.
      expect(
        (await adapter(restricted).send({ message: 'hello' }, 'default')).delivery,
      ).toBeString();
    } finally {
      await restricted.stop();
    }
  });

  test('a missing envelope names the fields and sends nothing', async () => {
    const before = emulator.requests.length;
    const incomplete = new ResendNotificationAdapter(
      credentialAdapters({ default: { resendApiKey: 're_default_key' } }),
      http(emulator),
    );

    await expect(incomplete.send({ message: 'hello' })).rejects.toThrow(
      /missing resendFrom, resendTo/u,
    );
    expect(emulator.requests.length).toBe(before);
  });
});
