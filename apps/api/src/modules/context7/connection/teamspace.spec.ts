import { describe, expect, test } from 'bun:test';
import {
  context7LedgerScope,
  context7PersonalTeamspace,
  readContext7Teamspaces,
} from './teamspace';

const personal = { id: 'team-personal', name: 'Xiro', isPersonal: true, role: 'owner' };

describe('Context7 teamspace verification', () => {
  test('exactly one personal teamspace is a verified entitlement', () => {
    expect(context7PersonalTeamspace({ teamspaces: [personal] })?.id).toBe('team-personal');
    expect(context7PersonalTeamspace({ teamspaces: [] })).toBeUndefined();
    expect(
      context7PersonalTeamspace({ teamspaces: [personal, { id: 'team-work', isPersonal: false }] }),
    ).toBeUndefined();
    expect(
      context7PersonalTeamspace({ teamspaces: [{ ...personal, isPersonal: false }] }),
    ).toBeUndefined();
    expect(
      context7PersonalTeamspace({ teamspaces: [{ id: 'bad id', isPersonal: true }] }),
    ).toBeUndefined();
  });

  test('two credentials in one teamspace resolve to one ledger scope', () => {
    const first = context7PersonalTeamspace({ teamspaces: [personal] })!;
    const second = context7PersonalTeamspace({ teamspaces: [personal] })!;
    expect(context7LedgerScope(first.id)).toBe(context7LedgerScope(second.id));
    expect(context7LedgerScope(first.id)).toBe('context7:teamspace:team-personal');
    expect(context7LedgerScope('team-work')).not.toBe(context7LedgerScope(first.id));
  });

  test('a malformed teamspace id is refused, never interpolated', () => {
    expect(() => context7LedgerScope('bad id')).toThrow(/Invalid Context7 teamspace/u);
  });

  test('the teamspace list drops unreadable entries instead of inventing them', () => {
    expect(
      readContext7Teamspaces({
        teamspaces: [personal, { id: 42 }, { name: 'no id' }],
      }),
    ).toEqual([{ id: 'team-personal', name: 'Xiro', role: 'owner' }]);
  });
});
