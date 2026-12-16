import { randomUUID } from 'node:crypto';
import type { Queryable } from '../database';
import { asIsoOrNull, asJson, asNumber } from '../database-values';
import type { QuotaSnapshot } from './quota-contract';
import { remaining, windowKey } from './quota-contract';

/** A snapshot as stored: the contract fields plus its ledger id. */
export type StoredSnapshot = QuotaSnapshot & { readonly id: string };

/** The ledger identity: Workspace + scope + metric + window. */
export type LedgerIdentity = {
  readonly workspaceId: string;
  readonly scope: string;
  readonly metric: string;
  readonly windowKey: string;
};

export type CounterState = {
  readonly id: string;
  readonly unit: string;
  readonly capacity: number;
  readonly used: number;
  readonly reserved: number;
  readonly remaining: number;
  readonly version: number;
  readonly lastSnapshotAt: string | null;
};

export type ReserveOutcome =
  | {
      readonly status: 'reserved';
      readonly reservationId: string;
      readonly remainingBefore: number;
      readonly remainingAfter: number;
      readonly counterVersion: number;
    }
  | {
      readonly status: 'replayed';
      readonly reservationId: string;
      readonly reservationStatus: 'reserved' | 'confirmed' | 'released';
      readonly remaining: number;
      readonly counterVersion: number;
    }
  | { readonly status: 'attempt-conflict'; readonly existingAmount: number }
  | { readonly status: 'insufficient'; readonly remaining: number }
  | { readonly status: 'no-counter' };

export type SettlementOutcome =
  | { readonly status: 'confirmed'; readonly actual: number; readonly replayed: boolean }
  | { readonly status: 'released'; readonly replayed: boolean }
  | {
      readonly status: 'ambiguous';
      readonly held: true;
      readonly replayed: boolean;
    }
  | { readonly status: 'conflict'; readonly existing: 'confirmed' | 'released' }
  | { readonly status: 'unknown' };

export type ReconcileOutcome = {
  readonly applied: boolean;
  readonly drift: number;
  readonly used: number;
  readonly remaining: number;
  readonly reason?: 'older-evidence';
};

type CounterRow = {
  id: string;
  unit: string;
  capacity: unknown;
  used: unknown;
  reserved: unknown;
  version: unknown;
  last_snapshot_at: unknown;
};

type ReservationRow = {
  id: string;
  counter_id: string;
  amount: unknown;
  status: 'reserved' | 'confirmed' | 'released';
  actual: unknown;
};

function counter(row: CounterRow): CounterState {
  const capacity = asNumber(row.capacity);
  const used = asNumber(row.used);
  const reserved = asNumber(row.reserved);
  return {
    id: row.id,
    unit: row.unit,
    capacity,
    used,
    reserved,
    remaining: remaining(capacity, used, reserved),
    version: asNumber(row.version),
    lastSnapshotAt: asIsoOrNull(row.last_snapshot_at),
  };
}

const COUNTER_COLUMNS = 'id, unit, capacity, used, reserved, version, last_snapshot_at';

/**
 * The quota ledger's PostgreSQL mechanics.
 *
 * Every method takes an open Workspace transaction. Admission is one guarded
 * UPDATE over `used + reserved`; a settlement is a row-locked reservation
 * update plus its counter movement; a reconciliation compares a Provider
 * snapshot with the counter and never silently lowers confirmed usage.
 */
export class QuotaLedger {
  identity(snapshot: QuotaSnapshot): LedgerIdentity {
    return {
      workspaceId: snapshot.workspaceId,
      scope: snapshot.scope,
      metric: snapshot.metric,
      windowKey: windowKey(snapshot.window),
    };
  }

  async counter(db: Queryable, identity: LedgerIdentity): Promise<CounterState | undefined> {
    const rows = await db.query<CounterRow>(
      `SELECT ${COUNTER_COLUMNS} FROM quota_counters
        WHERE workspace_id = $1 AND scope = $2 AND metric = $3 AND window_key = $4`,
      [identity.workspaceId, identity.scope, identity.metric, identity.windowKey],
    );
    return rows[0] ? counter(rows[0]) : undefined;
  }

  /**
   * Holds `amount` units for one attempt.
   *
   * The capacity comes from the snapshot in the same transaction, never from a
   * stored allowance rule. A repeated attempt returns its recorded reservation
   * instead of holding twice; a failed guard rolls the hold back.
   */
  async reserve(
    db: Queryable,
    snapshot: QuotaSnapshot,
    attemptId: string,
    amount: number,
  ): Promise<ReserveOutcome> {
    const identity = this.identity(snapshot);
    await db.query(
      `INSERT INTO quota_counters
         (id, workspace_id, scope, metric, window_key, unit, capacity)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (workspace_id, scope, metric, window_key)
       DO UPDATE SET capacity = EXCLUDED.capacity, unit = EXCLUDED.unit, updated_at = now()`,
      [
        randomUUID(),
        identity.workspaceId,
        identity.scope,
        identity.metric,
        identity.windowKey,
        snapshot.unit,
        snapshot.limit,
      ],
    );

    const existing = await this.reservation(db, identity.workspaceId, attemptId);
    if (existing) return await this.classify(db, existing, amount);

    await db.query('SAVEPOINT quota_reserve');
    const guarded = await db.query<CounterRow>(
      `UPDATE quota_counters
          SET reserved = reserved + $5, version = version + 1, updated_at = now()
        WHERE workspace_id = $1 AND scope = $2 AND metric = $3 AND window_key = $4
          AND used + reserved + $5 <= capacity
        RETURNING ${COUNTER_COLUMNS}`,
      [identity.workspaceId, identity.scope, identity.metric, identity.windowKey, amount],
    );
    const updated = guarded[0];
    if (!updated) {
      await db.query('ROLLBACK TO SAVEPOINT quota_reserve');
      const current = await this.counter(db, identity);
      return { status: 'insufficient', remaining: current?.remaining ?? 0 };
    }
    const reservationId = randomUUID();
    const inserted = await db.query<{ id: string }>(
      `INSERT INTO quota_reservations (id, workspace_id, counter_id, attempt_id, amount)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (workspace_id, attempt_id) DO NOTHING
       RETURNING id`,
      [reservationId, identity.workspaceId, updated.id, attemptId, amount],
    );
    if (!inserted[0]) {
      // A concurrent retry of the same attempt won: undo this hold and answer
      // from its committed reservation.
      await db.query('ROLLBACK TO SAVEPOINT quota_reserve');
      const winner = await this.reservation(db, identity.workspaceId, attemptId);
      return winner
        ? await this.classify(db, winner, amount)
        : { status: 'attempt-conflict', existingAmount: 0 };
    }
    const state = counter(updated);
    const remainingAfter = state.remaining;
    await this.ledger(db, {
      workspaceId: identity.workspaceId,
      counterId: updated.id,
      reservationId,
      attemptId,
      kind: 'reserve',
      deltaUsed: 0,
      deltaReserved: amount,
      remaining: remainingAfter,
      snapshotId: undefined,
      detail: { requested: amount },
    });
    await db.query('RELEASE SAVEPOINT quota_reserve');
    return {
      status: 'reserved',
      reservationId,
      remainingBefore: remainingAfter + amount,
      remainingAfter,
      counterVersion: state.version,
    };
  }

  /** Settles a reservation as consumed; a retry returns the recorded result. */
  async confirm(
    db: Queryable,
    workspaceId: string,
    attemptId: string,
    actual?: number,
  ): Promise<SettlementOutcome> {
    const reservation = await this.lock(db, workspaceId, attemptId);
    if (!reservation) return { status: 'unknown' };
    if (reservation.status === 'confirmed')
      return {
        status: 'confirmed',
        actual: asNumber(reservation.actual),
        replayed: true,
      };
    if (reservation.status === 'released') return { status: 'conflict', existing: 'released' };
    const held = asNumber(reservation.amount);
    const consumed =
      actual !== undefined && Number.isSafeInteger(actual) && actual >= 0 ? actual : held;
    const counters = await db.query<CounterRow>(
      `UPDATE quota_counters
          SET used = used + $2, reserved = reserved - $3, version = version + 1, updated_at = now()
        WHERE id = $1 AND workspace_id = $4 AND reserved >= $3
        RETURNING ${COUNTER_COLUMNS}`,
      [reservation.counter_id, consumed, held, workspaceId],
    );
    if (!counters[0]) throw new Error('Quota counter is inconsistent with its reservation');
    await db.query(
      `UPDATE quota_reservations
          SET status = 'confirmed', actual = $2, settled_at = now()
        WHERE id = $1`,
      [reservation.id, consumed],
    );
    const state = counter(counters[0]);
    await this.ledger(db, {
      workspaceId,
      counterId: reservation.counter_id,
      reservationId: reservation.id,
      attemptId,
      kind: 'confirm',
      deltaUsed: consumed,
      deltaReserved: -held,
      remaining: state.remaining,
      snapshotId: undefined,
      detail: { held, actual: consumed },
    });
    return { status: 'confirmed', actual: consumed, replayed: false };
  }

  /** Gives a reservation's hold back; a retry returns the recorded result. */
  async release(db: Queryable, workspaceId: string, attemptId: string): Promise<SettlementOutcome> {
    const reservation = await this.lock(db, workspaceId, attemptId);
    if (!reservation) return { status: 'unknown' };
    if (reservation.status === 'released') return { status: 'released', replayed: true };
    if (reservation.status === 'confirmed') return { status: 'conflict', existing: 'confirmed' };
    const held = asNumber(reservation.amount);
    const counters = await db.query<CounterRow>(
      `UPDATE quota_counters
          SET reserved = reserved - $2, version = version + 1, updated_at = now()
        WHERE id = $1 AND workspace_id = $3 AND reserved >= $2
        RETURNING ${COUNTER_COLUMNS}`,
      [reservation.counter_id, held, workspaceId],
    );
    if (!counters[0]) throw new Error('Quota counter is inconsistent with its reservation');
    await db.query(
      `UPDATE quota_reservations SET status = 'released', settled_at = now() WHERE id = $1`,
      [reservation.id],
    );
    const state = counter(counters[0]);
    await this.ledger(db, {
      workspaceId,
      counterId: reservation.counter_id,
      reservationId: reservation.id,
      attemptId,
      kind: 'release',
      deltaUsed: 0,
      deltaReserved: -held,
      remaining: state.remaining,
      snapshotId: undefined,
      detail: { held },
    });
    return { status: 'released', replayed: false };
  }

  /**
   * Records that an upstream dispatch ended without a usable answer.
   *
   * The hold stays: the Provider may have consumed it. A later confirmation
   * or release resolves it; repeating the same dispatch id is a no-op.
   */
  async ambiguous(
    db: Queryable,
    workspaceId: string,
    attemptId: string,
    dispatchId: string,
    detail: Record<string, unknown> = {},
  ): Promise<SettlementOutcome> {
    const reservation = await this.lock(db, workspaceId, attemptId);
    if (!reservation) return { status: 'unknown' };
    if (reservation.status !== 'reserved')
      return { status: 'conflict', existing: reservation.status };
    const seen = await db.query<{ id: string }>(
      `SELECT id FROM quota_ledger
        WHERE attempt_id = $1 AND kind = 'ambiguous' AND detail->>'dispatchId' = $2
        LIMIT 1`,
      [attemptId, dispatchId],
    );
    if (seen[0]) return { status: 'ambiguous', held: true, replayed: true };
    const counters = await db.query<CounterRow>(
      `SELECT ${COUNTER_COLUMNS} FROM quota_counters WHERE id = $1 AND workspace_id = $2`,
      [reservation.counter_id, workspaceId],
    );
    const state = counter(counters[0]!);
    await this.ledger(db, {
      workspaceId,
      counterId: reservation.counter_id,
      reservationId: reservation.id,
      attemptId,
      kind: 'ambiguous',
      deltaUsed: 0,
      deltaReserved: 0,
      remaining: state.remaining,
      snapshotId: undefined,
      detail: { dispatchId, ...detail },
    });
    return { status: 'ambiguous', held: true, replayed: false };
  }

  /**
   * Reconciles a fresh Provider snapshot with the ledger.
   *
   * A higher Provider count raises confirmed usage. A lower one is recorded as
   * drift but does not lower usage: provider reads can lag, and over-admitting
   * is the failure this ledger exists to prevent. Only newer evidence is
   * compared.
   */
  async reconcile(db: Queryable, snapshot: StoredSnapshot): Promise<ReconcileOutcome> {
    const identity = this.identity(snapshot);
    await db.query(
      `INSERT INTO quota_counters
         (id, workspace_id, scope, metric, window_key, unit, capacity)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (workspace_id, scope, metric, window_key)
       DO UPDATE SET capacity = EXCLUDED.capacity, unit = EXCLUDED.unit, updated_at = now()`,
      [
        randomUUID(),
        identity.workspaceId,
        identity.scope,
        identity.metric,
        identity.windowKey,
        snapshot.unit,
        snapshot.limit,
      ],
    );
    const rows = await db.query<CounterRow>(
      `SELECT ${COUNTER_COLUMNS} FROM quota_counters
        WHERE workspace_id = $1 AND scope = $2 AND metric = $3 AND window_key = $4
        FOR UPDATE`,
      [identity.workspaceId, identity.scope, identity.metric, identity.windowKey],
    );
    const current = counter(rows[0]!);
    const observedAt = new Date(snapshot.observedAt);
    if (current.lastSnapshotAt && observedAt.toISOString() <= current.lastSnapshotAt) {
      return {
        applied: false,
        drift: current.used - snapshot.used,
        used: current.used,
        remaining: current.remaining,
        reason: 'older-evidence',
      };
    }
    const snapshotId = snapshot.id;
    if (snapshot.used >= current.used) {
      const delta = snapshot.used - current.used;
      const updated = await db.query<CounterRow>(
        `UPDATE quota_counters
            SET used = $2, last_snapshot_id = $3, last_snapshot_at = $4,
                version = version + 1, updated_at = now()
          WHERE id = $1 AND workspace_id = $5
          RETURNING ${COUNTER_COLUMNS}`,
        [current.id, snapshot.used, snapshotId, observedAt.toISOString(), identity.workspaceId],
      );
      const state = counter(updated[0]!);
      await this.ledger(db, {
        workspaceId: identity.workspaceId,
        counterId: current.id,
        reservationId: undefined,
        attemptId: undefined,
        kind: 'reconcile',
        deltaUsed: delta,
        deltaReserved: 0,
        remaining: state.remaining,
        snapshotId,
        detail: { providerUsed: snapshot.used, localUsed: current.used, drift: 0 },
      });
      return {
        applied: true,
        drift: 0,
        used: state.used,
        remaining: state.remaining,
      };
    }
    const drift = current.used - snapshot.used;
    await db.query(
      `UPDATE quota_counters
          SET last_snapshot_id = $2, last_snapshot_at = $3, updated_at = now()
        WHERE id = $1 AND workspace_id = $4`,
      [current.id, snapshotId, observedAt.toISOString(), identity.workspaceId],
    );
    await this.ledger(db, {
      workspaceId: identity.workspaceId,
      counterId: current.id,
      reservationId: undefined,
      attemptId: undefined,
      kind: 'reconcile',
      deltaUsed: 0,
      deltaReserved: 0,
      remaining: current.remaining,
      snapshotId,
      detail: { providerUsed: snapshot.used, localUsed: current.used, drift },
    });
    return { applied: true, drift, used: current.used, remaining: current.remaining };
  }

  private async reservation(
    db: Queryable,
    workspaceId: string,
    attemptId: string,
  ): Promise<ReservationRow | undefined> {
    const rows = await db.query<ReservationRow>(
      `SELECT id, counter_id, amount, status, actual FROM quota_reservations
        WHERE workspace_id = $1 AND attempt_id = $2`,
      [workspaceId, attemptId],
    );
    return rows[0];
  }

  private async lock(
    db: Queryable,
    workspaceId: string,
    attemptId: string,
  ): Promise<ReservationRow | undefined> {
    const rows = await db.query<ReservationRow>(
      `SELECT id, counter_id, amount, status, actual FROM quota_reservations
        WHERE workspace_id = $1 AND attempt_id = $2
        FOR UPDATE`,
      [workspaceId, attemptId],
    );
    return rows[0];
  }

  private async classify(
    db: Queryable,
    reservation: ReservationRow,
    amount: number,
  ): Promise<ReserveOutcome> {
    const existingAmount = asNumber(reservation.amount);
    if (existingAmount !== amount) return { status: 'attempt-conflict', existingAmount };
    const counters = await db.query<CounterRow>(
      `SELECT ${COUNTER_COLUMNS} FROM quota_counters WHERE id = $1`,
      [reservation.counter_id],
    );
    const state = counter(counters[0]!);
    return {
      status: 'replayed',
      reservationId: reservation.id,
      reservationStatus: reservation.status,
      remaining: state.remaining,
      counterVersion: state.version,
    };
  }

  private async ledger(
    db: Queryable,
    entry: {
      workspaceId: string;
      counterId: string;
      reservationId?: string;
      attemptId?: string;
      kind: 'reserve' | 'confirm' | 'release' | 'ambiguous' | 'reconcile';
      deltaUsed: number;
      deltaReserved: number;
      remaining: number;
      snapshotId?: string;
      detail: Record<string, unknown>;
    },
  ): Promise<void> {
    await db.query(
      `INSERT INTO quota_ledger
         (workspace_id, counter_id, reservation_id, attempt_id, kind,
          delta_used, delta_reserved, remaining, snapshot_id, detail)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)`,
      [
        entry.workspaceId,
        entry.counterId,
        entry.reservationId ?? null,
        entry.attemptId ?? null,
        entry.kind,
        entry.deltaUsed,
        entry.deltaReserved,
        entry.remaining,
        entry.snapshotId ?? null,
        entry.detail,
      ],
    );
  }
}

export type LedgerEntry = {
  readonly id: number;
  readonly kind: string;
  readonly deltaUsed: number;
  readonly deltaReserved: number;
  readonly remaining: number;
  readonly detail: Record<string, unknown>;
  readonly createdAt: string;
};

export function ledgerEntry(row: {
  id: unknown;
  kind: string;
  delta_used: unknown;
  delta_reserved: unknown;
  remaining: unknown;
  detail: unknown;
  created_at: unknown;
}): LedgerEntry {
  return {
    id: asNumber(row.id),
    kind: row.kind,
    deltaUsed: asNumber(row.delta_used),
    deltaReserved: asNumber(row.delta_reserved),
    remaining: asNumber(row.remaining),
    detail: asJson<Record<string, unknown>>(row.detail),
    createdAt: new Date(String(row.created_at)).toISOString(),
  };
}
