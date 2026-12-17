import { describe, expect, test } from 'bun:test';
import { RESEND_DEFAULT_SUBJECT, readResendRecipients, resendEnvelope } from './envelope';

describe('Resend envelope', () => {
  test('the default subject is kept when none is configured', () => {
    expect(
      resendEnvelope({ from: 'Control <control@example.test>', to: 'ops@example.test' }),
    ).toEqual({
      from: 'Control <control@example.test>',
      to: ['ops@example.test'],
      subject: RESEND_DEFAULT_SUBJECT,
    });
  });

  test('recipients are split, trimmed and de-duplicated', () => {
    expect(readResendRecipients(' a@example.test, b@example.test ,a@example.test')).toEqual([
      'a@example.test',
      'b@example.test',
    ]);
  });

  test('a stored recipient array is read like the form string', () => {
    expect(readResendRecipients([' a@example.test ', 'b@example.test', 'a@example.test'])).toEqual([
      'a@example.test',
      'b@example.test',
    ]);
    expect(() => readResendRecipients([42])).toThrow(/recipient/u);
    expect(() => readResendRecipients([])).toThrow(/recipient/u);
  });

  test('a missing envelope names the fields and never invents them', () => {
    expect(() => resendEnvelope({})).toThrow(/missing resendFrom, resendTo/u);
    expect(() => resendEnvelope({ from: 'a@example.test' })).toThrow(/missing resendTo/u);
    expect(() => resendEnvelope({ to: 'b@example.test' })).toThrow(/missing resendFrom/u);
  });

  test('a malformed address or an oversized list is refused', () => {
    expect(() => resendEnvelope({ from: 'nope', to: 'ops@example.test' })).toThrow(/sender/u);
    expect(() =>
      resendEnvelope({
        from: 'control@example.test',
        to: 'ops@example.test',
        subject: 'x'.repeat(201),
      }),
    ).toThrow(/200/u);
  });
});
