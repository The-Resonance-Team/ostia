import { describe, expect, test } from 'bun:test';
import { redactAuditMetadata } from './credential-store';

describe('audit metadata redaction', () => {
  test('replaces anything that looks like secret material', () => {
    expect(
      redactAuditMetadata({
        provider: 'cloudflare',
        fromKeyVersion: 'v1',
        toKeyVersion: 'v2',
        value: 'super-secret',
        apiToken: 'super-secret',
        wrappedDek: 'super-secret',
        ciphertext: 'super-secret',
      }),
    ).toEqual({
      provider: 'cloudflare',
      fromKeyVersion: 'v1',
      toKeyVersion: 'v2',
      value: '[REDACTED]',
      apiToken: '[REDACTED]',
      wrappedDek: '[REDACTED]',
      ciphertext: '[REDACTED]',
    });
  });

  test('truncates long strings and keeps non-strings', () => {
    const redacted = redactAuditMetadata({ reason: 'x'.repeat(300), version: 3, from: null });
    expect(String(redacted.reason).length).toBeLessThanOrEqual(203);
    expect(redacted.version).toBe(3);
    expect(redacted.from).toBeNull();
  });
});
