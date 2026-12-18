import { randomUUID } from 'node:crypto';
import { AbuseLimiter } from '../abuse/abuse-limits';
import { AuditLog } from '../audit/audit-log';
import type { Queryable, SqlDatabase } from '../database';
import { asIso, asIsoOrNull, asJson, asNumber } from '../database-values';
import { SYSTEM_ACTOR, type AuditActor } from '../identity/principal';
import {
  isFresh,
  isQuotaUnit,
  isQuotaWindow,
  windowKey,
  type AdmissionExplanation,
  type AdmissionReason,
  type QuotaAdmissionDecision,
  type QuotaAdmissionRequest,
  type QuotaSettlement,
  type QuotaSnapshot,
} from './quota-contract';
import {
  ledgerEntry,
  QuotaLedger,
  type LedgerEntry,
  type ReconcileOutcome,
  type StoredSnapshot,
} from './quota-ledger';

/** The caller supplied a value outside the quota contract. */
export class QuotaContractError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'QuotaContractError';
  }
}

export type QuotaExplanation = {
  readonly decision: QuotaAdmissionDecision;
  readonly reservation?: {
    readonly id: string;
    readonly status: 'reserved' | 'confirmed' | 'released';
    readonly amount: number;
    readonly actual: number | null;
    readonly createdAt: string;
    readonly settledAt: string | null;
  };
  readonly ledger: readonly LedgerEntry[];
};

type SnapshotRow = {
  id: string;
  workspace_id: string;
  scope: string;
  metric: string;
  window_key: string;
  window_spec: unknown;
  unit: string;
  capacity: unknown;
  used: unknown;
  observed_at: unknown;
  expires_at: unknown;
  source: string;
  revision: string;
};

type AdmissionRow = {
  id: string;
  workspace_id: string;
  attempt_id: string;
  scope: string;
  metric: string;
  window_key: string;
  unit: string;
  requested: unknown;
  allowed: boolean;
  reason: string;
  pinned: boolean;
  snapshot_id: string | null;
  snapshot_observed_at: unknown;
  snapshot_expires_at: unknown;
  remaining_before: unknown;
  remaining_after: unknown;
  counter_version: unknown;
  detail: unknown;
  created_at: unknown;
};

const SNAPSHOT_COLUMNS = `id, workspace_id, scope, metric, window_key, window_spec, unit,
  capacity, used, observed_at, expires_at, source, revision`;

const ADMISSION_COLUMNS = `id, workspace_id, attempt_id, scope, metric, window_key, unit,
  requested, allowed, reason, pinned, snapshot_id, snapshot_observed_at,
  snapshot_expires_at, remaining_before, remaining_after, counter_version, detail, created_at`;

function storedSnapshot(row: SnapshotRow): StoredSnapshot {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    scope: row.scope,
    metric: row.metric,
    unit: row.unit as QuotaSnapshot['unit'],
    window: asJson<QuotaSnapshot['window']>(row.window_spec),
    limit: asNumber(row.capacity),
    used: asNumber(row.used),
    observedAt: asIso(row.observed_at),
    expiresAt: asIso(row.expires_at),
    source: row.source,
    revision: row.revision,
  };
}

function snapshotSummary(snapshot: StoredSnapshot): NonNullable<AdmissionExplanation['snapshot']> {
  return {
    id: snapshot.id,
    observedAt: snapshot.observedAt,
    expiresAt: snapshot.expiresAt,
    source: snapshot.source,
    revision: snapshot.revision,
    limit: snapshot.limit,
    used: snapshot.used,
  };
}

function decisionFromRow(row: AdmissionRow): QuotaAdmissionDecision {
  const detail = asJson<Record<string, unknown>>(row.detail);
  const snapshot = detail.snapshot as AdmissionExplanation['snapshot'] | undefined;
  const reservationId = typeof detail.reservationId === 'string' ? detail.reservationId : undefined;
  return {
    allowed: row.allowed,
    reason: row.reason as AdmissionReason,
    attemptId: row.attempt_id,
    ...(reservationId ? { reservationId } : {}),
    replayed: true,
    explanation: {
      attemptId: row.attempt_id,
      scope: row.scope,
      metric: row.metric,
      windowKey: row.window_key,
      unit: row.unit,
      requested: asNumber(row.requested),
      pinned: row.pinned,
      allowed: row.allowed,
      reason: row.reason as AdmissionReason,
      ...(snapshot ? { snapshot } : {}),
      ...(row.remaining_before === null ? {} : { remainingBefore: asNumber(row.remaining_before) }),
      ...(row.remaining_after === null ? {} : { remainingAfter: asNumber(row.remaining_after) }),
      ...(row.counter_version === null ? {} : { counterVersion: asNumber(row.counter_version) }),
      ...(reservationId ? { reservationId } : {}),
      ...(Object.keys(detail).length ? { detail } : {}),
    },
  };
}

function assertSnapshot(snapshot: QuotaSnapshot): void {
  for (const [name, value] of [
    ['workspaceId', snapshot.workspaceId],
    ['scope', snapshot.scope],
    ['metric', snapshot.metric],
    ['source', snapshot.source],
    ['revision', snapshot.revision],
  ] as const) {
    if (typeof value !== 'string' || value.trim() === '')
      throw new QuotaContractError(`snapshot ${name} must be a non-empty string`);
  }
  if (!isQuotaUnit(snapshot.unit)) throw new QuotaContractError('snapshot unit is not supported');
  if (!isQuotaWindow(snapshot.window)) throw new QuotaContractError('snapshot window is not valid');
  for (const [name, value] of [
    ['limit', snapshot.limit],
    ['used', snapshot.used],
  ] as const) {
    if (!Number.isSafeInteger(value) || value < 0)
      throw new QuotaContractError(`snapshot ${name} must be a non-negative safe integer`);
  }
  const observed = Date.parse(snapshot.observedAt);
  const expires = Date.parse(snapshot.expiresAt);
  if (!Number.isFinite(observed) || !Number.isFinite(expires) || expires <= observed)
    throw new QuotaContractError('snapshot expiry must be after its observation');
}

/**
 * Quota admission: the one path every dispatch route uses to spend an
 * entitlement.
 *
 * The decision always names its evidence and its reason. A missing, expired,
 * differently-united or differently-windowed snapshot denies; a pinned route
 * is explained but not exempt. A hold is created by the ledger's guarded
 * UPDATE, and the admission record is written in the same transaction.
 */
export class QuotaAdmission {
  private readonly ledger: QuotaLedger;

  constructor(
    private readonly db: SqlDatabase,
    private readonly audit: AuditLog,
    private readonly abuse: AbuseLimiter = new AbuseLimiter(),
  ) {
    this.ledger = new QuotaLedger();
  }

  /** Stores Provider evidence idempotently and returns its ledger id. */
  async recordSnapshot(snapshot: QuotaSnapshot): Promise<{ id: string; created: boolean }> {
    assertSnapshot(snapshot);
    return await this.db.withWorkspace(snapshot.workspaceId, async (db) => {
      const stored = await this.storeSnapshot(db, snapshot);
      return { id: stored.id, created: stored.created };
    });
  }

  private async storeSnapshot(
    db: Queryable,
    snapshot: QuotaSnapshot,
  ): Promise<StoredSnapshot & { created: boolean }> {
    const id = randomUUID();
    const inserted = await db.query<SnapshotRow>(
      `INSERT INTO quota_snapshots
         (id, workspace_id, scope, metric, window_key, window_spec, unit,
          capacity, used, observed_at, expires_at, source, revision)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10, $11, $12, $13)
       ON CONFLICT (workspace_id, scope, metric, window_key, revision) DO NOTHING
       RETURNING ${SNAPSHOT_COLUMNS}`,
      [
        id,
        snapshot.workspaceId,
        snapshot.scope,
        snapshot.metric,
        windowKey(snapshot.window),
        snapshot.window,
        snapshot.unit,
        snapshot.limit,
        snapshot.used,
        snapshot.observedAt,
        snapshot.expiresAt,
        snapshot.source,
        snapshot.revision,
      ],
    );
    if (inserted[0]) return { ...storedSnapshot(inserted[0]), created: true };
    const existing = await db.query<SnapshotRow>(
      `SELECT ${SNAPSHOT_COLUMNS} FROM quota_snapshots
        WHERE workspace_id = $1 AND scope = $2 AND metric = $3 AND window_key = $4
          AND revision = $5`,
      [
        snapshot.workspaceId,
        snapshot.scope,
        snapshot.metric,
        windowKey(snapshot.window),
        snapshot.revision,
      ],
    );
    return { ...storedSnapshot(existing[0]!), created: false };
  }

  /**
   * Admits or denies one attempt.
   *
   * The whole decision runs in one Workspace transaction: evidence read, hold,
   * admission record and audit commit together. Repeating an attempt id
   * returns the recorded decision instead of a second hold.
   */
  async admit(
    request: QuotaAdmissionRequest,
    actor: AuditActor = SYSTEM_ACTOR,
  ): Promise<QuotaAdmissionDecision> {
    if (typeof request.attemptId !== 'string' || request.attemptId.trim() === '')
      throw new QuotaContractError('attemptId must be a non-empty string');
    if (!isQuotaUnit(request.unit)) throw new QuotaContractError('request unit is not supported');
    if (!isQuotaWindow(request.window)) throw new QuotaContractError('request window is not valid');
    const now = request.now ?? Date.now();
    if (!Number.isSafeInteger(request.amount) || request.amount <= 0) {
      return {
        allowed: false,
        reason: 'invalid-amount',
        attemptId: request.attemptId,
        explanation: {
          attemptId: request.attemptId,
          scope: request.scope,
          metric: request.metric,
          windowKey: windowKey(request.window),
          unit: request.unit,
          requested: request.amount,
          pinned: request.pinned === true,
          allowed: false,
          reason: 'invalid-amount',
        },
      };
    }
    return await this.db.withWorkspace(request.workspaceId, async (db) => {
      const existing = await this.admissionRow(db, request.workspaceId, request.attemptId);
      if (existing) return decisionFromRow(existing);

      // Abuse limits run before any quota evidence: the caller's operation
      // budget is part of the admission decision, and the counter increments
      // in this same transaction so an allowed request and its budget commit
      // together. A denial is recorded like any other refusal.
      const abuse = await this.abuse.check(db, {
        workspaceId: request.workspaceId,
        operation: request.operation ?? 'quota.admit',
        actor,
        now,
      });
      if (!abuse.allowed) {
        const dimension = abuse.dimension ?? 'workspace';
        const counter = dimension === 'user' ? abuse.user : abuse.workspace;
        return await this.deny(db, request, 'abuse-limit', actor, {
          detail: {
            abuse: {
              operation: abuse.operation,
              dimension,
              retryAfterSeconds: abuse.retryAfterSeconds,
              limit: counter.limit,
              count: counter.count,
              windowSeconds: counter.windowSeconds,
            },
          },
        });
      }

      const snapshots = await db.query<SnapshotRow>(
        `SELECT ${SNAPSHOT_COLUMNS} FROM quota_snapshots
          WHERE workspace_id = $1 AND scope = $2 AND metric = $3 AND window_key = $4
          ORDER BY observed_at DESC, received_at DESC
          LIMIT 1`,
        [request.workspaceId, request.scope, request.metric, windowKey(request.window)],
      );
      let snapshot = snapshots[0] ? storedSnapshot(snapshots[0]) : undefined;
      if (!snapshot) {
        // Evidence for the same entitlement in another window is a window
        // mismatch, not an absence: the caller must record the new window.
        const otherWindow = await db.query<SnapshotRow>(
          `SELECT ${SNAPSHOT_COLUMNS} FROM quota_snapshots
            WHERE workspace_id = $1 AND scope = $2 AND metric = $3
            ORDER BY observed_at DESC, received_at DESC
            LIMIT 1`,
          [request.workspaceId, request.scope, request.metric],
        );
        if (otherWindow[0]) {
          snapshot = storedSnapshot(otherWindow[0]);
          return await this.deny(db, request, 'window-mismatch', actor, {
            snapshot,
            detail: { requestedWindowKey: windowKey(request.window) },
          });
        }
        return await this.deny(db, request, 'missing-evidence', actor, {
          detail: { pinned: request.pinned === true },
        });
      }
      if (snapshot.unit !== request.unit)
        return await this.deny(db, request, 'unit-mismatch', actor, { snapshot });
      if (windowKey(snapshot.window) !== windowKey(request.window))
        return await this.deny(db, request, 'window-mismatch', actor, { snapshot });
      if (!isFresh(snapshot, now))
        return await this.deny(db, request, 'stale-evidence', actor, { snapshot });

      // The snapshot is the Provider-measured baseline (ADR 0011): apply it
      // before reserving so a stale local counter cannot oversubscribe usage
      // the Provider already reported. Reconciliation never lowers confirmed
      // usage, so a lagging read cannot hand capacity back.
      await this.ledger.reconcile(db, snapshot);

      const outcome = await this.ledger.reserve(db, snapshot, request.attemptId, request.amount);
      switch (outcome.status) {
        case 'reserved':
          return await this.allow(db, request, snapshot, actor, {
            reservationId: outcome.reservationId,
            remainingBefore: outcome.remainingBefore,
            remainingAfter: outcome.remainingAfter,
            counterVersion: outcome.counterVersion,
          });
        case 'replayed':
          return await this.deny(
            db,
            request,
            outcome.reservationStatus === 'reserved' ? 'allowed' : 'attempt-settled',
            actor,
            {
              snapshot,
              remainingAfter: outcome.remaining,
              counterVersion: outcome.counterVersion,
              detail: {
                reservationId: outcome.reservationId,
                reservationStatus: outcome.reservationStatus,
              },
            },
          );
        case 'insufficient':
          return await this.deny(db, request, 'insufficient', actor, {
            snapshot,
            remainingAfter: outcome.remaining,
          });
        case 'attempt-conflict':
          return await this.deny(db, request, 'attempt-conflict', actor, {
            snapshot,
            detail: { existingAmount: outcome.existingAmount },
          });
        case 'no-counter':
          return await this.deny(db, request, 'missing-evidence', actor, { snapshot });
      }
    });
  }

  /** Confirms a hold as consumed; a retry returns the recorded settlement. */
  async confirm(input: {
    workspaceId: string;
    attemptId: string;
    actual?: number;
    actor?: AuditActor;
  }): Promise<QuotaSettlement> {
    const actor = input.actor ?? SYSTEM_ACTOR;
    const outcome = await this.db.withWorkspace(input.workspaceId, async (db) => {
      const settlement = await this.ledger.confirm(
        db,
        input.workspaceId,
        input.attemptId,
        input.actual,
      );
      await this.audit.append(db, {
        workspaceId: input.workspaceId,
        eventKey: `quota.confirm:${input.workspaceId}:${input.attemptId}`,
        actor,
        action: 'quota.confirm',
        subject: input.attemptId,
        metadata: { status: settlement.status, actual: input.actual ?? null },
      });
      return settlement;
    });
    return outcome;
  }

  /** Releases a hold; a retry returns the recorded settlement. */
  async release(input: {
    workspaceId: string;
    attemptId: string;
    actor?: AuditActor;
  }): Promise<QuotaSettlement> {
    const actor = input.actor ?? SYSTEM_ACTOR;
    return await this.db.withWorkspace(input.workspaceId, async (db) => {
      const settlement = await this.ledger.release(db, input.workspaceId, input.attemptId);
      await this.audit.append(db, {
        workspaceId: input.workspaceId,
        eventKey: `quota.release:${input.workspaceId}:${input.attemptId}`,
        actor,
        action: 'quota.release',
        subject: input.attemptId,
        metadata: { status: settlement.status },
      });
      return settlement;
    });
  }

  /**
   * Records an upstream result that cannot be classified.
   *
   * The hold stays (the Provider may have consumed it) and the dispatch id
   * makes the record idempotent. A later confirm or release resolves it.
   */
  async ambiguous(input: {
    workspaceId: string;
    attemptId: string;
    dispatchId: string;
    actor?: AuditActor;
    detail?: Record<string, unknown>;
  }): Promise<QuotaSettlement> {
    const actor = input.actor ?? SYSTEM_ACTOR;
    return await this.db.withWorkspace(input.workspaceId, async (db) => {
      const settlement = await this.ledger.ambiguous(
        db,
        input.workspaceId,
        input.attemptId,
        input.dispatchId,
        input.detail,
      );
      await this.audit.append(db, {
        workspaceId: input.workspaceId,
        eventKey: `quota.ambiguous:${input.workspaceId}:${input.attemptId}:${input.dispatchId}`,
        actor,
        action: 'quota.ambiguous',
        subject: input.attemptId,
        metadata: { dispatchId: input.dispatchId, status: settlement.status },
      });
      return settlement;
    });
  }

  /**
   * Compares a stored Provider snapshot with the ledger.
   *
   * Storing evidence and reconciling it is one transaction, so a crash cannot
   * leave a snapshot that was never compared.
   */
  async reconcile(
    snapshot: QuotaSnapshot,
    actor: AuditActor = SYSTEM_ACTOR,
  ): Promise<ReconcileOutcome & { snapshotId: string }> {
    assertSnapshot(snapshot);
    return await this.db.withWorkspace(snapshot.workspaceId, async (db) => {
      const stored = await this.storeSnapshot(db, snapshot);
      const outcome = await this.ledger.reconcile(db, stored);
      await this.audit.append(db, {
        workspaceId: snapshot.workspaceId,
        eventKey: `quota.reconcile:${snapshot.workspaceId}:${stored.id}`,
        actor,
        action: 'quota.reconcile',
        subject: `${snapshot.scope}:${snapshot.metric}`,
        metadata: {
          snapshotId: stored.id,
          applied: outcome.applied,
          drift: outcome.drift,
          used: outcome.used,
          remaining: outcome.remaining,
        },
      });
      return { ...outcome, snapshotId: stored.id };
    });
  }

  /** The recorded decision, its reservation and every ledger entry. */
  async explain(workspaceId: string, attemptId: string): Promise<QuotaExplanation | undefined> {
    return await this.db.withWorkspace(workspaceId, async (db) => {
      const admission = await this.admissionRow(db, workspaceId, attemptId);
      if (!admission) return undefined;
      const reservations = await db.query<{
        id: string;
        status: 'reserved' | 'confirmed' | 'released';
        amount: unknown;
        actual: unknown;
        created_at: unknown;
        settled_at: unknown;
      }>(
        `SELECT id, status, amount, actual, created_at, settled_at
           FROM quota_reservations WHERE workspace_id = $1 AND attempt_id = $2`,
        [workspaceId, attemptId],
      );
      const entries = await db.query<{
        id: unknown;
        kind: string;
        delta_used: unknown;
        delta_reserved: unknown;
        remaining: unknown;
        detail: unknown;
        created_at: unknown;
      }>(
        `SELECT id, kind, delta_used, delta_reserved, remaining, detail, created_at
           FROM quota_ledger WHERE workspace_id = $1 AND attempt_id = $2 ORDER BY id`,
        [workspaceId, attemptId],
      );
      const reservation = reservations[0];
      return {
        decision: decisionFromRow(admission),
        ...(reservation
          ? {
              reservation: {
                id: reservation.id,
                status: reservation.status,
                amount: asNumber(reservation.amount),
                actual: reservation.actual === null ? null : asNumber(reservation.actual),
                createdAt: asIso(reservation.created_at),
                settledAt: asIsoOrNull(reservation.settled_at),
              },
            }
          : {}),
        ledger: entries.map(ledgerEntry),
      };
    });
  }

  private async admissionRow(
    db: Queryable,
    workspaceId: string,
    attemptId: string,
  ): Promise<AdmissionRow | undefined> {
    const rows = await db.query<AdmissionRow>(
      `SELECT ${ADMISSION_COLUMNS} FROM quota_admissions
        WHERE workspace_id = $1 AND attempt_id = $2`,
      [workspaceId, attemptId],
    );
    return rows[0];
  }

  private async allow(
    db: Queryable,
    request: QuotaAdmissionRequest,
    snapshot: StoredSnapshot,
    actor: AuditActor,
    result: {
      reservationId: string;
      remainingBefore: number;
      remainingAfter: number;
      counterVersion: number;
    },
  ): Promise<QuotaAdmissionDecision> {
    return await this.record(db, request, snapshot, actor, {
      allowed: true,
      reason: 'allowed',
      ...result,
    });
  }

  private async deny(
    db: Queryable,
    request: QuotaAdmissionRequest,
    reason: AdmissionReason,
    actor: AuditActor,
    evidence: {
      snapshot?: StoredSnapshot;
      remainingBefore?: number;
      remainingAfter?: number;
      counterVersion?: number;
      detail?: Record<string, unknown>;
    } = {},
  ): Promise<QuotaAdmissionDecision> {
    return await this.record(db, request, evidence.snapshot, actor, {
      allowed: reason === 'allowed',
      reason,
      remainingBefore: evidence.remainingBefore,
      remainingAfter: evidence.remainingAfter,
      counterVersion: evidence.counterVersion,
      detail: evidence.detail,
    });
  }

  /**
   * Writes one admission record (idempotently) and its audit event.
   *
   * `allowed` is only true with a reservation; a replay of an in-flight
   * reservation is an allowed answer with no new hold.
   */
  private async record(
    db: Queryable,
    request: QuotaAdmissionRequest,
    snapshot: StoredSnapshot | undefined,
    actor: AuditActor,
    result: {
      allowed: boolean;
      reason: AdmissionReason;
      reservationId?: string;
      remainingBefore?: number;
      remainingAfter?: number;
      counterVersion?: number;
      detail?: Record<string, unknown>;
    },
  ): Promise<QuotaAdmissionDecision> {
    const id = randomUUID();
    const detail: Record<string, unknown> = {
      ...result.detail,
      ...(snapshot ? { snapshot: snapshotSummary(snapshot) } : {}),
      ...(result.reservationId ? { reservationId: result.reservationId } : {}),
    };
    const inserted = await db.query<{ id: string }>(
      `INSERT INTO quota_admissions
         (id, workspace_id, attempt_id, scope, metric, window_key, unit, requested,
          allowed, reason, pinned, snapshot_id, snapshot_observed_at, snapshot_expires_at,
          remaining_before, remaining_after, counter_version, detail)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18::jsonb)
       ON CONFLICT (workspace_id, attempt_id) DO NOTHING
       RETURNING id`,
      [
        id,
        request.workspaceId,
        request.attemptId,
        request.scope,
        request.metric,
        windowKey(request.window),
        request.unit,
        request.amount,
        result.allowed,
        result.reason,
        request.pinned === true,
        snapshot?.id ?? null,
        snapshot?.observedAt ?? null,
        snapshot?.expiresAt ?? null,
        result.remainingBefore ?? null,
        result.remainingAfter ?? null,
        result.counterVersion ?? null,
        detail,
      ],
    );
    if (!inserted[0]) {
      const existing = await this.admissionRow(db, request.workspaceId, request.attemptId);
      return decisionFromRow(existing!);
    }
    await this.audit.append(db, {
      workspaceId: request.workspaceId,
      eventKey: `quota.admission:${request.workspaceId}:${request.attemptId}`,
      actor,
      action: result.allowed ? 'quota.admitted' : 'quota.denied',
      subject: `${request.scope}:${request.metric}`,
      metadata: {
        reason: result.reason,
        requested: request.amount,
        unit: request.unit,
        windowKey: windowKey(request.window),
        pinned: request.pinned === true,
        snapshotId: snapshot?.id ?? null,
        remainingAfter: result.remainingAfter ?? null,
      },
    });
    return {
      allowed: result.allowed,
      reason: result.reason,
      attemptId: request.attemptId,
      ...(result.reservationId ? { reservationId: result.reservationId } : {}),
      explanation: {
        attemptId: request.attemptId,
        scope: request.scope,
        metric: request.metric,
        windowKey: windowKey(request.window),
        unit: request.unit,
        requested: request.amount,
        pinned: request.pinned === true,
        allowed: result.allowed,
        reason: result.reason,
        ...(snapshot ? { snapshot: snapshotSummary(snapshot) } : {}),
        ...(result.remainingBefore === undefined
          ? {}
          : { remainingBefore: result.remainingBefore }),
        ...(result.remainingAfter === undefined ? {} : { remainingAfter: result.remainingAfter }),
        ...(result.counterVersion === undefined ? {} : { counterVersion: result.counterVersion }),
        ...(result.reservationId ? { reservationId: result.reservationId } : {}),
        ...(Object.keys(detail).length ? { detail } : {}),
      },
    };
  }
}
