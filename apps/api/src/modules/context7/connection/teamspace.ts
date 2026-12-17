import type { Context7Teamspace } from '@ostia/contracts';
import { isRecord } from '../../../record';
import { Context7ConnectionError } from './errors';

/** A teamspace id is an opaque provider id, never a key. */
export const CONTEXT7_TEAMSPACE_PATTERN = /^[A-Za-z0-9_-]{1,128}$/u;

/** Read one teamspace entry; an entry without a usable id is dropped. */
export function readContext7Teamspace(value: unknown): Context7Teamspace | undefined {
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    !CONTEXT7_TEAMSPACE_PATTERN.test(value.id)
  )
    return undefined;
  return {
    id: value.id,
    ...(typeof value.name === 'string' ? { name: value.name } : {}),
    ...(typeof value.role === 'string' ? { role: value.role } : {}),
    ...(value.ownerPlan === null || typeof value.ownerPlan === 'string'
      ? { ownerPlan: value.ownerPlan }
      : {}),
  };
}

/** Every readable teamspace in one teamspace-list answer. */
export function readContext7Teamspaces(payload: unknown): Context7Teamspace[] {
  const list = isRecord(payload) && Array.isArray(payload.teamspaces) ? payload.teamspaces : [];
  return list.flatMap((entry) => {
    const teamspace = readContext7Teamspace(entry);
    return teamspace ? [teamspace] : [];
  });
}

/**
 * The one personal teamspace a Context7 key belongs to.
 *
 * A shared allowance is scoped by teamspace, not by token: two credentials
 * can spend the same allowance. Anything other than exactly one personal
 * teamspace is unverified, so the caller fails closed.
 */
export function context7PersonalTeamspace(payload: unknown): Context7Teamspace | undefined {
  const list = isRecord(payload) && Array.isArray(payload.teamspaces) ? payload.teamspaces : [];
  if (list.length !== 1) return undefined;
  const entry = list[0];
  if (!isRecord(entry) || entry.isPersonal !== true) return undefined;
  return readContext7Teamspace(entry);
}

/**
 * The stable ledger scope of one verified teamspace.
 *
 * Every credential that resolves to this teamspace uses this exact scope, so
 * the platform ledger sees one counter however many keys reach it.
 */
export function context7LedgerScope(teamspace: string): string {
  if (!CONTEXT7_TEAMSPACE_PATTERN.test(teamspace))
    throw new Context7ConnectionError('Invalid Context7 teamspace.');
  return `context7:teamspace:${teamspace}`;
}
