import { describe, expect, test } from 'bun:test';
import { redact, redactText } from './redact';

describe('redact', () => {
  test('replaces Credential values and keeps keys', () => {
    expect(redact({ apiToken: 'super-secret-token' })).toEqual({
      apiToken: '[REDACTED]',
    });
  });

  test('walks nested Provider-grouped maps and arrays', () => {
    expect(
      redact({ fakecloud: { notifications: { apiToken: 'one-secret' } }, tokens: ['two-secret'] }),
    ).toEqual({
      fakecloud: { notifications: { apiToken: '[REDACTED]' } },
      tokens: ['[REDACTED]'],
    });
  });

  test('keeps non-string values', () => {
    expect(redact({ configured: true, count: 2, nothing: null })).toEqual({
      configured: true,
      count: 2,
      nothing: null,
    });
  });

  test('never leaves a Credential value in redacted text', () => {
    const text = 'upstream https://api.example.com?token=super-secret-token failed';

    const redacted = redactText(text, ['super-secret-token']);

    expect(redacted).not.toContain('super-secret-token');
    expect(redacted).toContain('[REDACTED]');
  });

  test('handles every occurrence, not only the first', () => {
    expect(redactText('token abc123 and abc123 again', ['abc123'])).toBe(
      'token [REDACTED] and [REDACTED] again',
    );
  });

  test('redacts short values too', () => {
    expect(redactText('code is xy now', ['xy'])).toBe('code is [REDACTED] now');
  });

  test('replaces the longest value first so a shorter substring cannot survive as fragments', () => {
    // "abcd" contains "abc": replacing "abc" first would leave "d" behind.
    expect(redactText('secret abcd', ['abc', 'abcd'])).toBe('secret [REDACTED]');
    expect(redactText('secret abcd', ['abcd', 'abc'])).toBe('secret [REDACTED]');
  });

  test('ignores empty values and duplicates', () => {
    expect(redactText('a b', ['', 'a', 'a'])).toBe('[REDACTED] b');
  });
});
