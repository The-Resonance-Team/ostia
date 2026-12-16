import { describe, expect, test } from 'bun:test';
import {
  cloudflareAccountOverlap,
  matchCloudflareAccounts,
  normalizeCloudflareAccountId,
} from './account';

const A = 'a'.repeat(32);
const B = 'B'.repeat(32);

describe('Cloudflare Account IDs', () => {
  test('normalizes case and rejects anything that is not 32 hex characters', () => {
    expect(normalizeCloudflareAccountId(A)).toBe(A);
    expect(normalizeCloudflareAccountId(B)).toBe(B.toLowerCase());
    expect(normalizeCloudflareAccountId('short')).toBeUndefined();
    expect(normalizeCloudflareAccountId(undefined)).toBeUndefined();
  });
});

describe('account overlap by Cloudflare Account ID', () => {
  test('matches a discovered ID to its existing Control label', () => {
    const matched = matchCloudflareAccounts(
      [{ id: A, name: 'Renamed Cloud' }],
      [{ account: 'ops', cloudflareId: A }],
    );
    expect(matched).toEqual([{ account: 'ops', cloudflareId: A, created: false }]);
  });

  test('gives each new ID a distinct label even when names collide', () => {
    const matched = matchCloudflareAccounts(
      [
        { id: A, name: 'Production' },
        { id: B.toLowerCase(), name: 'Production' },
      ],
      [],
    );
    expect(matched.map(({ account }) => account)).toEqual([
      'Production',
      `Cloudflare ${B.toLowerCase()}`,
    ]);
    expect(matched.every(({ created }) => created)).toBe(true);
  });

  test('the same ID discovered by two tokens binds once, keeping the first name', () => {
    const matched = matchCloudflareAccounts(
      [
        { id: A, name: 'First Name' },
        { id: A.toUpperCase(), name: 'Second Name' },
      ],
      [],
    );
    expect(matched).toEqual([{ account: 'First Name', cloudflareId: A, created: true }]);
  });

  test('never binds two Cloudflare IDs to one label', () => {
    const matched = matchCloudflareAccounts(
      [
        { id: A, name: 'Taken' },
        { id: B.toLowerCase(), name: 'Taken' },
      ],
      [{ account: 'Taken' }],
    );
    expect(new Set(matched.map(({ account }) => account)).size).toBe(2);
  });

  test('two tokens seeing one ID share the overlap entry', () => {
    const overlap = cloudflareAccountOverlap([
      { id: 'one', accounts: [A, B.toLowerCase()] },
      { id: 'two', accounts: [A] },
    ]);
    expect(overlap.get(A)).toEqual(['one', 'two']);
    expect(overlap.get(B.toLowerCase())).toEqual(['one']);
  });
});
