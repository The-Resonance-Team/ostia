import { describe, expect, test } from 'bun:test';
import type { CloudflareServiceReadCheck } from '@ostia/contracts';
import { summarizeCloudflareServiceReads } from './service-reads';

function check(state: CloudflareServiceReadCheck['state']): CloudflareServiceReadCheck {
  return {
    account: 'default',
    capability: 'storage',
    state,
    message: state,
    checkedAt: '2026-12-16T00:00:00.000Z',
  };
}

describe('Cloudflare service read summary', () => {
  test('no supported read is unsupported', () => {
    expect(summarizeCloudflareServiceReads([check('unsupported')]).state).toBe('unsupported');
  });

  test('every read verified is verified', () => {
    expect(summarizeCloudflareServiceReads([check('verified'), check('verified')])).toMatchObject({
      state: 'verified',
      verified: 2,
      total: 2,
    });
  });

  test('a mix of verified and failed is partial', () => {
    expect(
      summarizeCloudflareServiceReads([check('verified'), check('unauthorized')]),
    ).toMatchObject({
      state: 'partial',
      verified: 1,
      total: 2,
    });
  });

  test('an ambiguous answer outranks a rejection', () => {
    expect(summarizeCloudflareServiceReads([check('unauthorized'), check('ambiguous')]).state).toBe(
      'ambiguous',
    );
    expect(summarizeCloudflareServiceReads([check('unauthorized')]).state).toBe('unauthorized');
  });
});
