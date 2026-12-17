import type { Context7Ledger } from '@ostia/contracts';
import { context7LedgerScope } from '../connection/teamspace';

type Entry = {
  readonly teamspace: string;
  readonly credentials: Set<string>;
  readonly reservations: Map<string, number>;
  settled: number;
};

export type Context7ReserveOutcome =
  'reserved' | 'replayed' | 'insufficient' | 'unbound' | 'attempt-conflict';

/**
 * One allowance ledger per verified Context7 teamspace.
 *
 * A Context7 allowance belongs to the teamspace, not to a token. Credentials
 * that resolve to the same teamspace are bound to the same entry, so a hold
 * made through one key is visible to every other key. An unverified
 * teamspace has no ledger and reserves nothing (fail closed).
 *
 * This is the provider-owned policy; the durable counter is the platform
 * quota ledger, which scopes the same verified teamspace.
 */
export class Context7Ledgers {
  private readonly entries = new Map<string, Entry>();

  /**
   * Bind one credential to its verified teamspace; the same teamspace is one
   * ledger. A credential that moves moves with it: it is removed from every
   * other ledger, so a replaced key never keeps counting against two.
   */
  bind(account: string, teamspace: string): Context7Ledger {
    const scope = context7LedgerScope(teamspace);
    for (const [otherScope, other] of this.entries) {
      if (otherScope === scope) continue;
      other.credentials.delete(account);
      if (other.credentials.size === 0 && other.reservations.size === 0 && other.settled === 0)
        this.entries.delete(otherScope);
    }
    const entry = this.entries.get(scope) ?? {
      teamspace,
      credentials: new Set<string>(),
      reservations: new Map<string, number>(),
      settled: 0,
    };
    entry.credentials.add(account);
    this.entries.set(scope, entry);
    return summary(scope, entry);
  }

  /** The ledger one Account was bound to, or undefined while unverified. */
  scopeOf(account: string): string | undefined {
    for (const [scope, entry] of this.entries) if (entry.credentials.has(account)) return scope;
    return undefined;
  }

  /** Reserve one request against the teamspace's shared allowance. */
  reserve(
    teamspace: string,
    attemptId: string,
    amount: number,
    limit: number,
  ): Context7ReserveOutcome {
    const entry = this.entries.get(context7LedgerScope(teamspace));
    if (!entry) return 'unbound';
    const existing = entry.reservations.get(attemptId);
    if (existing !== undefined) return existing === amount ? 'replayed' : 'attempt-conflict';
    if (!Number.isSafeInteger(amount) || amount <= 0) return 'insufficient';
    if (remaining(entry, limit) < amount) return 'insufficient';
    entry.reservations.set(attemptId, amount);
    return 'reserved';
  }

  /** Settle a reservation with the provider's actual usage. */
  confirm(teamspace: string, attemptId: string, actual?: number): boolean {
    const entry = this.entries.get(context7LedgerScope(teamspace));
    const held = entry?.reservations.get(attemptId);
    if (!entry || held === undefined) return false;
    entry.reservations.delete(attemptId);
    entry.settled += typeof actual === 'number' && actual >= 0 ? actual : held;
    return true;
  }

  /** Give a reservation back after a failure that did no work. */
  release(teamspace: string, attemptId: string): boolean {
    const entry = this.entries.get(context7LedgerScope(teamspace));
    return entry?.reservations.delete(attemptId) ?? false;
  }

  /** What is left in one teamspace after settled usage and live holds. */
  remaining(teamspace: string, limit: number): number {
    const entry = this.entries.get(context7LedgerScope(teamspace));
    return entry ? remaining(entry, limit) : 0;
  }

  /** Every ledger with the credentials that share it. */
  summaries(): Context7Ledger[] {
    return [...this.entries].map(([scope, entry]) => summary(scope, entry));
  }
}

function remaining(entry: Entry, limit: number): number {
  const reserved = [...entry.reservations.values()].reduce((total, amount) => total + amount, 0);
  return Math.max(0, limit - entry.settled - reserved);
}

function summary(scope: string, entry: Entry): Context7Ledger {
  return {
    scope,
    teamspace: entry.teamspace,
    credentials: [...entry.credentials].sort(),
  };
}
