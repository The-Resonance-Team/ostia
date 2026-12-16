import { describe, expect, test } from 'bun:test';
import { redactAuditMetadata } from './redact';

describe('audit metadata redaction boundary', () => {
  test('replaces credential-shaped keys, including key and session forms', () => {
    expect(
      redactAuditMetadata({
        apiKey: 'fake-secret',
        api_key: 'fake-secret',
        authorization: 'Bearer fake-secret',
        cookie: 'session=fake-secret',
        privateKey: 'fake-secret',
        sessionKey: 'fake-secret',
        passphrase: 'fake-secret',
        hmac: 'fake-secret',
        nested: { accessKey: 'fake-secret', wrappedKey: 'fake-secret' },
      }),
    ).toEqual({
      apiKey: '[REDACTED]',
      api_key: '[REDACTED]',
      authorization: '[REDACTED]',
      cookie: '[REDACTED]',
      privateKey: '[REDACTED]',
      sessionKey: '[REDACTED]',
      passphrase: '[REDACTED]',
      hmac: '[REDACTED]',
      nested: { accessKey: '[REDACTED]', wrappedKey: '[REDACTED]' },
    });
  });

  test('keeps non-secret identifiers for explainability', () => {
    expect(
      redactAuditMetadata({
        keyId: 'key-1',
        idempotencyKey: 'idempotency-1',
        fromKeyVersion: 'v1',
        toKeyVersion: 'v2',
        eventKey: 'event-1',
        publicKey: 'public-material',
      }),
    ).toEqual({
      keyId: 'key-1',
      idempotencyKey: 'idempotency-1',
      fromKeyVersion: 'v1',
      toKeyVersion: 'v2',
      eventKey: 'event-1',
      publicKey: 'public-material',
    });
  });

  test('walks arrays and drops structures past the depth limit', () => {
    const redacted = redactAuditMetadata({
      list: ['ok', { apiKey: 'fake-secret' }],
      deep: { a: { b: { c: { d: { e: { f: { g: { h: { i: 'fake-secret' } } } } } } } } },
    });
    expect(redacted.list).toEqual(['ok', { apiKey: '[REDACTED]' }]);
    expect(JSON.stringify(redacted)).not.toContain('fake-secret');
  });
});
