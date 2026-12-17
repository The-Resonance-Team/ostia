import { describe, expect, test } from 'bun:test';
import { Context7Ledgers } from './ledger';

describe('Context7 shared ledger', () => {
  test('two credentials in the same teamspace share one ledger', () => {
    const ledgers = new Context7Ledgers();
    const first = ledgers.bind('default', 'team-personal');
    const second = ledgers.bind('alias', 'team-personal');
    expect(second.scope).toBe(first.scope);
    expect(second.credentials).toEqual(['alias', 'default']);
    expect(ledgers.summaries()).toHaveLength(1);
    expect(ledgers.scopeOf('default')).toBe(ledgers.scopeOf('alias'));
  });

  test('a hold through one credential blocks the other in the same teamspace', () => {
    const ledgers = new Context7Ledgers();
    ledgers.bind('default', 'team-personal');
    ledgers.bind('alias', 'team-personal');
    expect(ledgers.reserve('team-personal', 'attempt-a', 1, 1)).toBe('reserved');
    expect(ledgers.reserve('team-personal', 'attempt-b', 1, 1)).toBe('insufficient');
    expect(ledgers.remaining('team-personal', 1)).toBe(0);
    expect(ledgers.release('team-personal', 'attempt-a')).toBe(true);
    expect(ledgers.reserve('team-personal', 'attempt-b', 1, 1)).toBe('reserved');
    expect(ledgers.confirm('team-personal', 'attempt-b')).toBe(true);
    expect(ledgers.remaining('team-personal', 1)).toBe(0);
  });

  test('a different teamspace is a separate allowance', () => {
    const ledgers = new Context7Ledgers();
    ledgers.bind('default', 'team-personal');
    ledgers.bind('work', 'team-work');
    expect(ledgers.summaries()).toHaveLength(2);
    expect(ledgers.reserve('team-personal', 'attempt-a', 1, 1)).toBe('reserved');
    expect(ledgers.reserve('team-work', 'attempt-b', 1, 1)).toBe('reserved');
  });

  test('a credential that moves teamspaces leaves its old ledger', () => {
    const ledgers = new Context7Ledgers();
    ledgers.bind('default', 'team-personal');
    ledgers.bind('default', 'team-work');
    expect(ledgers.scopeOf('default')).toBe('context7:teamspace:team-work');
    expect(ledgers.summaries()).toEqual([
      { scope: 'context7:teamspace:team-work', teamspace: 'team-work', credentials: ['default'] },
    ]);
  });

  test('an unverified teamspace has no ledger and reserves nothing', () => {
    const ledgers = new Context7Ledgers();
    expect(ledgers.reserve('team-unverified', 'attempt', 1, 1_000)).toBe('unbound');
    expect(ledgers.remaining('team-unverified', 1_000)).toBe(0);
    expect(ledgers.confirm('team-unverified', 'attempt')).toBe(false);
  });

  test('a repeated attempt is replayed, not held twice', () => {
    const ledgers = new Context7Ledgers();
    ledgers.bind('default', 'team-personal');
    expect(ledgers.reserve('team-personal', 'attempt', 2, 10)).toBe('reserved');
    expect(ledgers.reserve('team-personal', 'attempt', 2, 10)).toBe('replayed');
    expect(ledgers.reserve('team-personal', 'attempt', 3, 10)).toBe('attempt-conflict');
    expect(ledgers.remaining('team-personal', 10)).toBe(8);
  });
});
