import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import {
  ResendApiError,
  ResendEmail,
  resendEnvelope,
  resendReplay,
} from '../../src/modules/resend';
import { serveEmulator, type EmulateServer } from '../support/emulate-server';

// Two Accounts of one Provider, each with its own Resend key and envelope.
type Account = {
  readonly apiKey: string;
  readonly from: string;
  readonly to: string;
  readonly subject?: string;
};

const TABLE: Readonly<Record<string, Account>> = {
  default: {
    apiKey: 're_default_key',
    from: 'Control <control@example.com>',
    to: 'ops@example.com',
  },
  work: {
    apiKey: 're_work_key',
    from: 'Control <control@example.com>',
    to: 'oncall@example.com, security@example.com',
    subject: 'Work alert',
  },
};

/** The envelope one Account's stored fields resolve to. */
function envelope(account: string) {
  return resendEnvelope({
    from: TABLE[account].from,
    to: TABLE[account].to,
    subject: TABLE[account].subject,
  });
}

describe('Resend contract (provider send → stored email)', () => {
  let emulator: EmulateServer;

  beforeAll(async () => {
    emulator = await serveEmulator({
      service: 'resend',
      origins: ['https://api.resend.com'],
      seed: { resend: { domains: [{ name: 'example.com' }] } },
    });
  });

  afterAll(async () => {
    await emulator.stop();
  });

  const email = (server: EmulateServer = emulator) => new ResendEmail({ fetch: server.fetch });

  test.each(['default', 'work'] as const)(
    'account %s sends with its own key and the email is readable back',
    async (account) => {
      const sent = await email().send(TABLE[account].apiKey, envelope(account), account, {
        message: `hello from ${account}`,
      });
      expect(sent.account).toBe(account);
      expect(sent.delivery).toBeString();

      const stored = await fetch(`${emulator.origin}/emails/${sent.delivery}`);
      expect(stored.status).toBe(200);
      const body = (await stored.json()) as {
        from: string;
        to: string[];
        subject: string;
        text: string;
      };
      expect(body.from).toBe(TABLE[account].from);
      expect(body.to).toEqual(TABLE[account].to.split(',').map((address) => address.trim()));
      expect(body.text).toBe(`hello from ${account}`);
      expect(body.subject).toBe(TABLE[account].subject ?? 'Control center notification');

      // Resend keys no data per token, so the request proves whose key was used.
      expect(emulator.requests.at(-1)).toMatchObject({
        method: 'POST',
        path: '/emails',
        authorization: `Bearer ${TABLE[account].apiKey}`,
      });
    },
  );

  test('the account domains are readable with its own key', async () => {
    const report = await email().domains(TABLE.default.apiKey, 'default');
    expect(report.account).toBe('default');
    expect(report.domains.map((domain) => domain.name)).toEqual(['example.com']);
    expect(report.warnings).toEqual([]);
    // The emulator does not scope domains per token, so the request proves the key.
    expect(emulator.requests.at(-1)).toMatchObject({
      method: 'GET',
      path: '/domains',
      authorization: `Bearer ${TABLE.default.apiKey}`,
    });
  });

  test('a recipient the emulator disallows is a 403 rejection that is not replayed', async () => {
    // The allowlist is seed-only, so this test starts its own emulator.
    const restricted = await serveEmulator({
      service: 'resend',
      origins: ['https://api.resend.com'],
      seed: { resend: { allowlist: ['ops@example.com'] } },
    });
    try {
      const error = await email(restricted)
        .send(TABLE.work.apiKey, envelope('work'), 'work', { message: 'hello' })
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(ResendApiError);
      expect((error as ResendApiError).status).toBe(403);
      expect((error as ResendApiError).kind).toBe('forbidden');
      expect((error as Error).message).toMatch(/403.*not in the allowlist/u);
      // A rejection cannot succeed on retry: stop instead of replaying.
      expect(resendReplay(error)).toMatchObject({ action: 'stop', markPoolExhausted: false });

      // The allowed Account still sends through the same emulator.
      expect(
        (
          await email(restricted).send(TABLE.default.apiKey, envelope('default'), 'default', {
            message: 'hello',
          })
        ).delivery,
      ).toBeString();
    } finally {
      await restricted.stop();
    }
  });

  test('a missing envelope names the fields and sends nothing', async () => {
    const before = emulator.requests.length;
    expect(() => resendEnvelope({ from: TABLE.default.from })).toThrow(/missing resendTo/u);
    expect(() => resendEnvelope({ to: TABLE.default.to })).toThrow(/missing resendFrom/u);

    // An invalid request is refused by send() itself, before any HTTP call.
    await expect(
      email().send(TABLE.default.apiKey, envelope('default'), 'default', { message: ' ' }),
    ).rejects.toThrow(/message/u);
    expect(emulator.requests.length).toBe(before);
  });
});
