import { describe, expect, test } from 'bun:test';
import { CollectorRegistry } from './collector-registry';
import {
  COLLECTED_PAIRS,
  collectedCollectors,
  collectorEnabled,
} from './workspace-collector.module';
import { collectorFailure } from './workspace-collector';

describe('collectorFailure', () => {
  test('an HTTP status is named, never the words that came with it', () => {
    const upstream = Object.assign(new Error('Bearer fake-secret-key is revoked: SECRET-BODY'), {
      status: 401,
    });
    expect(collectorFailure(upstream)).toBe('The Provider rejected the Credential (HTTP 401).');
    expect(collectorFailure({ status: 403 })).toBe(
      'The Provider rejected the Credential (HTTP 403).',
    );
    expect(collectorFailure({ status: 429 })).toBe(
      'The Provider rate-limited the usage call (HTTP 429).',
    );
    expect(collectorFailure(Object.assign(new Error('SECRET-BODY'), { status: 503 }))).toBe(
      'The Provider usage call failed (HTTP 503).',
    );
  });

  test('a timeout is recognised from the abort, not from the message', () => {
    const timeout = Object.assign(new Error('SECRET-BODY'), { name: 'TimeoutError' });
    expect(collectorFailure(timeout)).toBe('The Provider usage call timed out.');
    expect(collectorFailure(Object.assign(new Error('x'), { name: 'AbortError' }))).toBe(
      'The Provider usage call timed out.',
    );
  });

  test('anything else is one generic sentence that carries no part of the error', () => {
    for (const unknown of [
      new Error('connect ECONNREFUSED 10.0.0.9:443 using token fake-secret-key'),
      new TypeError('fetch failed'),
      'a thrown string',
      null,
      undefined,
      { status: 'oops' },
      { status: 1.5 },
    ])
      expect(collectorFailure(unknown)).toBe('The Provider usage call could not be completed.');
  });
});

describe('collector composition', () => {
  test('the first slice is Context7, Firecrawl Search, Resend and Upstash Redis', () => {
    expect(COLLECTED_PAIRS.map(([provider, capability]) => `${provider}:${capability}`)).toEqual([
      'context7:ai',
      'firecrawl:search',
      'resend:notifications',
      'upstash:cache',
    ]);
  });

  test('every pair resolves to a registered collector that reads its own Credential', () => {
    const collectors = collectedCollectors(new CollectorRegistry());
    expect(collectors.map(({ provider, fields }) => [provider, ...fields])).toEqual([
      ['context7', 'context7ApiKey'],
      ['firecrawl', 'firecrawlApiKey'],
      ['resend', 'resendApiKey'],
      ['upstash', 'upstashEmail', 'upstashApiKey'],
    ]);
  });

  test('a pair without a registered collector stops the boot', () => {
    const empty = { find: () => undefined } as unknown as CollectorRegistry;
    expect(() => collectedCollectors(empty)).toThrow('No quota collector is registered');
  });
});

describe('collectorEnabled', () => {
  test('the writer is off unless asked for', () => {
    expect(collectorEnabled({})).toBe(false);
    expect(collectorEnabled({ OSTIA_COLLECTOR: '0', DATABASE_URL: 'postgres://x' })).toBe(false);
    expect(collectorEnabled({ OSTIA_COLLECTOR: 'yes', DATABASE_URL: 'postgres://x' })).toBe(false);
  });

  test('1 and true turn it on when a database is configured', () => {
    expect(collectorEnabled({ OSTIA_COLLECTOR: '1', DATABASE_URL: 'postgres://x' })).toBe(true);
    expect(collectorEnabled({ OSTIA_COLLECTOR: 'true', DATABASE_URL: 'postgres://x' })).toBe(true);
  });

  test('turning it on without a database is a boot error, not a silent no-op', () => {
    expect(() => collectorEnabled({ OSTIA_COLLECTOR: '1' })).toThrow('DATABASE_URL is not set');
    expect(() => collectorEnabled({ OSTIA_COLLECTOR: '1', DATABASE_URL: '  ' })).toThrow(
      'DATABASE_URL is not set',
    );
  });
});
