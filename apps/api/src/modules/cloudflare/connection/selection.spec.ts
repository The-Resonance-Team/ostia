import { describe, expect, test } from 'bun:test';
import {
  CloudflareAccessEvidence,
  cloudflareCandidates,
  orderCloudflareCandidates,
  setCloudflarePrimary,
} from './selection';
import type { CloudflareToken } from './token';

const A = 'a'.repeat(32);
const B = 'b'.repeat(32);

function token(overrides: Partial<CloudflareToken> & Pick<CloudflareToken, 'id'>): CloudflareToken {
  return { token: 'value-' + overrides.id, accounts: [A], ...overrides };
}

describe('Cloudflare token selection', () => {
  test('only tokens covering the account are candidates, ordered by permissions', () => {
    const tokens = [
      token({ id: 'low', permissions: { [A]: 1 } }),
      token({ id: 'high', permissions: { [A]: 5 } }),
      token({ id: 'other', accounts: [B] }),
    ];
    expect(cloudflareCandidates(tokens, A).map(({ value }) => value)).toEqual([
      'value-high',
      'value-low',
    ]);
  });

  test('the primary account breaks a permission tie (ADR 0017)', () => {
    const tokens = [
      token({ id: 'plain', permissions: { [A]: 2 } }),
      token({ id: 'primary', permissions: { [A]: 2 }, primaryAccountId: A }),
    ];
    expect(cloudflareCandidates(tokens, A)[0]?.value).toBe('value-primary');
  });

  test('changing the primary changes which token routes first per account', () => {
    const tokens = [
      token({
        id: 'one',
        accounts: [A, B],
        permissions: { [A]: 2, [B]: 2 },
        primaryAccountId: A,
      }),
      token({
        id: 'two',
        accounts: [A, B],
        permissions: { [A]: 2, [B]: 2 },
        primaryAccountId: A,
      }),
    ];
    const first = (accountId: string) =>
      cloudflareCandidates(tokens, accountId).map(({ value }) => value);
    expect(first(A)).toEqual(['value-one', 'value-two']);

    const changed = setCloudflarePrimary(tokens, 'one', B);
    expect(cloudflareCandidates(changed, A).map(({ value }) => value)).toEqual([
      'value-two',
      'value-one',
    ]);
    expect(cloudflareCandidates(changed, B).map(({ value }) => value)).toEqual([
      'value-one',
      'value-two',
    ]);
  });

  test('an explicit issuer wins over coverage', () => {
    const tokens = [token({ id: 'broad', permissions: { [A]: 9 } }), token({ id: 'narrow' })];
    const candidates = cloudflareCandidates(tokens, A).map((candidate, index) =>
      index === 1 ? { ...candidate, explicitIssuer: true } : candidate,
    );
    expect(orderCloudflareCandidates(candidates, 'issue')[0]?.value).toBe('value-narrow');
  });

  test('observed evidence puts a rejected token last for that operation only', () => {
    const evidence = new CloudflareAccessEvidence(() => 1_000);
    const tokens = [token({ id: 'bad', permissions: { [A]: 9 } }), token({ id: 'good' })];
    const candidates = cloudflareCandidates(tokens, A, evidence);
    evidence.remember(candidates[0]!.evidenceKey!, 'operation:read', false);
    evidence.remember(candidates[1]!.evidenceKey!, 'operation:read', true);
    expect(
      orderCloudflareCandidates(candidates, 'read', evidence).map(({ value }) => value),
    ).toEqual(['value-good', 'value-bad']);
    expect(
      orderCloudflareCandidates(candidates, 'write', evidence).map(({ value }) => value),
    ).toEqual(['value-bad', 'value-good']);
  });

  test('evidence expires', () => {
    let now = 1_000;
    const evidence = new CloudflareAccessEvidence(() => now);
    evidence.remember('key', 'operation:read', true);
    expect(evidence.rank('key', 'operation:read')).toBe(1);
    now += 16 * 60_000;
    expect(evidence.rank('key', 'operation:read')).toBe(0);
  });

  test('setPrimary only accepts an account the token discovered', () => {
    const tokens = [token({ id: 'one' })];
    expect(setCloudflarePrimary(tokens, 'one', A.toUpperCase())[0]?.primaryAccountId).toBe(A);
    expect(() => setCloudflarePrimary(tokens, 'one', B)).toThrow(
      'Select an account discovered by this token.',
    );
    expect(() => setCloudflarePrimary(tokens, 'missing', A)).toThrow(
      'Choose a saved Cloudflare token.',
    );
  });
});
