import { describe, expect, test } from 'bun:test';
import {
  parseResendAccountDocument,
  resendEnvelopeState,
  serializeResendAccountDocument,
  summarizeResendAccount,
  type ResendAccountDocument,
} from './account';

const document: ResendAccountDocument = {
  account: 'default',
  apiKey: 're-fixture-key',
  from: 'Control <control@example.test>',
  to: ['ops@example.test', 'oncall@example.test'],
  subject: 'Fixture',
};

describe('Resend Account document', () => {
  test('round-trips its key and envelope', () => {
    expect(parseResendAccountDocument(serializeResendAccountDocument(document))).toEqual(document);
  });

  test('the summary names the envelope fields, never the key', () => {
    const summary = summarizeResendAccount(document);
    expect(summary).toEqual({
      account: 'default',
      configured: true,
      envelope: { fromConfigured: true, toConfigured: true, subjectConfigured: true },
    });
    expect(JSON.stringify(summary)).not.toContain('re-fixture-key');
    expect(resendEnvelopeState({ account: 'default', apiKey: 're-fixture-key' })).toEqual({
      fromConfigured: false,
      toConfigured: false,
      subjectConfigured: false,
    });
  });

  test('an unreadable document is an error, not an empty Account', () => {
    expect(() => parseResendAccountDocument('not json')).toThrow(
      /Invalid shared Resend connection/u,
    );
    expect(() => parseResendAccountDocument(JSON.stringify({ account: '' }))).toThrow(
      /Invalid shared Resend connection/u,
    );
  });
});
