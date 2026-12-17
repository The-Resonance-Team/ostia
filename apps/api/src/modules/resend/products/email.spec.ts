import { describe, expect, test } from 'bun:test';
import {
  ResendApiError,
  isResendAmbiguousFailure,
  isResendPermissionRejection,
  resendReplay,
} from '../connection/errors';
import { resendEnvelope } from '../connection/envelope';
import { RESEND_SEND_CONTRACT, ResendEmail, readResendEmail } from './email';

const envelope = resendEnvelope({
  from: 'Control <control@example.test>',
  to: 'ops@example.test',
});

function serve(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetch = async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return handler(url, init);
  };
  return { calls, fetch };
}

describe('Resend email contract', () => {
  test('the contract is one operation with the message request', () => {
    expect(RESEND_SEND_CONTRACT).toEqual({
      operation: 'send-email',
      request: ['message'],
      response: ['delivery'],
    });
    expect(readResendEmail({ message: 'hello' })).toEqual({ message: 'hello' });
    expect(() => readResendEmail({ message: '' })).toThrow(/message/u);
    expect(() => readResendEmail({})).toThrow(/message/u);
  });

  test('a send uses the Account key and envelope and returns the email id', async () => {
    const { calls, fetch } = serve(() => Response.json({ id: 'email-1' }));
    const result = await new ResendEmail({ fetch }).send('re-fixture-key', envelope, 'default', {
      message: 'hello',
    });
    expect(result).toEqual({ account: 'default', delivery: 'email-1' });
    expect(calls[0]?.url).toBe('https://api.resend.com/emails');
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      from: 'Control <control@example.test>',
      to: ['ops@example.test'],
      subject: 'Control center notification',
      text: 'hello',
    });
    expect(new Headers(calls[0]?.init?.headers).get('authorization')).toBe('Bearer re-fixture-key');
  });

  test('a 403 keeps its status and the provider message', async () => {
    const { fetch } = serve(() =>
      Response.json({ message: 'Recipient not in the allowlist' }, { status: 403 }),
    );
    const error = await new ResendEmail({ fetch })
      .send('re-fixture-key', envelope, 'default', { message: 'hello' })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ResendApiError);
    expect((error as ResendApiError).status).toBe(403);
    expect((error as Error).message).toMatch(/403.*allowlist/u);
    expect(isResendPermissionRejection(error)).toBe(true);
  });

  test('a 200 without an id is ambiguous, never a fake delivery', async () => {
    const { fetch } = serve(() => Response.json({ ok: true }));
    const error = await new ResendEmail({ fetch })
      .send('re-fixture-key', envelope, 'default', { message: 'hello' })
      .catch((caught: unknown) => caught);
    expect(isResendAmbiguousFailure(error)).toBe(true);
  });

  test('domains keep only readable entries and warn about the rest', async () => {
    const { calls, fetch } = serve(() =>
      Response.json({
        data: [
          {
            id: 'd1',
            name: 'example.test',
            status: 'verified',
            capabilities: { sending: 'enabled' },
          },
          { id: 42, name: 'broken' },
        ],
      }),
    );
    const report = await new ResendEmail({ fetch }).domains('re-fixture-key', 'default');
    expect(report.domains).toEqual([
      { id: 'd1', name: 'example.test', status: 'verified', sending: 'enabled' },
    ]);
    expect(report.warnings).toHaveLength(1);
    expect(calls[0]?.init?.redirect).toBe('error');
  });

  test('only a 429 replays; a timeout or 5xx stops for reconciliation', () => {
    expect(resendReplay(new ResendApiError('rate-limited', 'limited'))).toMatchObject({
      action: 'retry',
      markPoolExhausted: true,
    });
    for (const kind of ['timeout', 'upstream', 'network', 'malformed'] as const)
      expect(resendReplay(new ResendApiError(kind, 'failed'))).toMatchObject({
        action: 'stop',
        markPoolExhausted: false,
      });
    expect(resendReplay(new ResendApiError('forbidden', 'denied')).action).toBe('stop');
  });
});
