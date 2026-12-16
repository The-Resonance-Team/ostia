import { describe, expect, test } from 'bun:test';
import {
  EMPTY_CLOUDFLARE_CONNECTION,
  parseCloudflareConnection,
  serializeCloudflareConnection,
} from './token';

const A = 'a'.repeat(32);
const B = 'b'.repeat(32);

describe('the stored Cloudflare connection document', () => {
  test('an absent value is an empty connection', () => {
    expect(parseCloudflareConnection(undefined)).toEqual(EMPTY_CLOUDFLARE_CONNECTION);
  });

  test('a legacy single token becomes the legacy entry with its only account primary', () => {
    const parsed = parseCloudflareConnection(
      JSON.stringify({ token: 'legacy-value', accounts: [A] }),
    );
    expect(parsed.tokens).toEqual([
      {
        id: 'legacy',
        token: 'legacy-value',
        accounts: [A],
        primaryAccountId: A,
        accountNames: undefined,
        permissions: undefined,
        discoveryFailed: undefined,
      },
    ]);
  });

  test('lower-cases and de-duplicates accounts and filters names and permissions by ID', () => {
    const parsed = parseCloudflareConnection(
      JSON.stringify({
        tokens: [
          {
            id: 'one',
            token: 'value',
            accounts: [A, A.toUpperCase()],
            primaryAccountId: A.toUpperCase(),
            accountNames: { [A]: 'Main', [B]: 'Not mine' },
            permissions: { [A]: 3, [B]: 9, other: 2 },
            discoveryFailed: true,
          },
        ],
        accounts: [{ id: A, account: 'ops', name: 'Main' }],
      }),
    );
    expect(parsed.tokens[0]).toMatchObject({
      accounts: [A],
      primaryAccountId: A,
      accountNames: { [A]: 'Main' },
      permissions: { [A]: 3 },
      discoveryFailed: true,
    });
    expect(parsed.accounts).toEqual([{ id: A, account: 'ops', name: 'Main' }]);
  });

  test('drops a primary the token cannot see', () => {
    const parsed = parseCloudflareConnection(
      JSON.stringify({
        tokens: [{ id: 'one', token: 'value', accounts: [A, B], primaryAccountId: 'c'.repeat(32) }],
      }),
    );
    expect(parsed.tokens[0]?.primaryAccountId).toBeUndefined();
  });

  test('rejects unreadable documents instead of dropping tokens silently', () => {
    expect(() => parseCloudflareConnection('{not json')).toThrow(
      'Invalid shared Cloudflare connection',
    );
    expect(() =>
      parseCloudflareConnection(
        JSON.stringify({ tokens: [{ id: 'one', token: '', accounts: [] }] }),
      ),
    ).toThrow('Invalid shared Cloudflare connection');
    expect(() =>
      parseCloudflareConnection(
        JSON.stringify({ tokens: [{ id: 'one', token: 'v', accounts: ['nope'] }] }),
      ),
    ).toThrow('Invalid shared Cloudflare connection');
  });

  test('round-trips through serialization', () => {
    const parsed = parseCloudflareConnection(
      JSON.stringify({
        tokens: [{ id: 'one', token: 'value', accounts: [A], primaryAccountId: A }],
        accounts: [{ id: A, account: 'ops' }],
      }),
    );
    expect(parseCloudflareConnection(serializeCloudflareConnection(parsed))).toEqual(parsed);
  });
});
