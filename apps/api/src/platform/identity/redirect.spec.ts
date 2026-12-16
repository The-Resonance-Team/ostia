import { describe, expect, test } from 'bun:test';
import { parseReturnTo, UnsafeRedirectError } from './redirect';

describe('returnTo', () => {
  test('accepts a same-host path', () => {
    expect(parseReturnTo('/settings?tab=keys', 'ostia.test')).toEqual({
      kind: 'path',
      path: '/settings?tab=keys',
    });
  });

  test('accepts an absolute URL on the configured domain', () => {
    const target = parseReturnTo('https://alpha.ostia.test/settings', 'ostia.test');
    expect(target?.kind).toBe('url');
  });

  test('rejects another origin and protocol-relative tricks', () => {
    for (const value of [
      'https://evil.example/',
      '//evil.example/',
      '/\\evil.example',
      'javascript:alert(1)',
      'https://user:pass@alpha.ostia.test/',
      'https://alpha.ostia.test.evil.example/',
    ]) {
      expect(() => parseReturnTo(value, 'ostia.test')).toThrow(UnsafeRedirectError);
    }
  });

  test('rejects control characters', () => {
    expect(() => parseReturnTo('/\r\nLocation: https://evil.example', 'ostia.test')).toThrow(
      UnsafeRedirectError,
    );
  });
});
