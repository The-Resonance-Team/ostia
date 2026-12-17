import { describe, expect, test } from 'bun:test';
import { readUpstashEndpoint, readUpstashScope } from './scope';

describe('Upstash scope', () => {
  test('accepts a bare host and an https URL, normalized to the host', () => {
    expect(readUpstashEndpoint('us1-merry-cat-32748.upstash.io')).toBe(
      'us1-merry-cat-32748.upstash.io',
    );
    expect(readUpstashEndpoint('https://us1-merry-cat-32748.upstash.io/')).toBe(
      'us1-merry-cat-32748.upstash.io',
    );
  });

  test('refuses a host the token must not be sent to', () => {
    for (const value of [
      'https://example.com',
      'http://us1-merry-cat-32748.upstash.io',
      'https://us1-merry-cat-32748.upstash.io/path',
      'https://user:pass@us1-merry-cat-32748.upstash.io',
      'not a host',
    ])
      expect(() => readUpstashEndpoint(value)).toThrow();
  });

  test('a scope names one database or region and rejects junk', () => {
    expect(readUpstashScope({ databaseId: 'db_1', region: 'us-east-1' })).toEqual({
      databaseId: 'db_1',
      region: 'us-east-1',
    });
    expect(readUpstashScope(undefined)).toEqual({});
    expect(() => readUpstashScope({ databaseId: 'bad id' })).toThrow(
      'Invalid Upstash database id.',
    );
    expect(() => readUpstashScope({ region: 'not a region' })).toThrow('Invalid Upstash region.');
  });
});
