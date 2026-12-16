import { describe, expect, test } from 'bun:test';
import { classifyHost, InvalidHostError, normalizeHost } from './host';

describe('host', () => {
  test('normalizes case, port and trailing dot', () => {
    expect(normalizeHost('Alpha.Ostia.Test.:3000')).toBe('alpha.ostia.test');
    expect(normalizeHost('ostia.test')).toBe('ostia.test');
  });

  test('rejects a missing or malformed host', () => {
    for (const bad of [
      undefined,
      '',
      'a,b',
      'user@host',
      'host/path',
      'host\\x',
      'host:abc',
      '[::1]:80',
    ]) {
      expect(() => normalizeHost(bad)).toThrow(InvalidHostError);
    }
  });

  test('classifies the apex, one tenant level, and everything else untrusted', () => {
    expect(classifyHost('ostia.test', 'ostia.test')).toEqual({ kind: 'apex', host: 'ostia.test' });
    expect(classifyHost('alpha.ostia.test', 'ostia.test')).toEqual({
      kind: 'tenant',
      host: 'alpha.ostia.test',
      slug: 'alpha',
    });
    for (const host of ['a.b.ostia.test', 'evil.example', '127.0.0.1', 'localhost']) {
      expect(classifyHost(host, 'ostia.test')).toEqual({ kind: 'untrusted', host });
    }
    expect(classifyHost('alpha.ostia.test', '')).toEqual({
      kind: 'untrusted',
      host: 'alpha.ostia.test',
    });
  });
});
