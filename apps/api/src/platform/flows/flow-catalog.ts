import { createHash } from 'node:crypto';
import type { Queryable, SqlDatabase } from '../database';
import { asIso, asNumber } from '../database-values';
import type { AuditActor } from '../identity/principal';

export const FLOW_STATES = ['enabled', 'disabled', 'retired'] as const;
export type FlowState = (typeof FLOW_STATES)[number];

export type FlowDefinition = {
  readonly id: string;
  readonly catalogVersion: number;
  readonly state: FlowState;
  readonly stateVersion: number;
  readonly reason: string | null;
  readonly reserved: boolean;
  readonly updatedAt: string;
};

export type CatalogVersion = {
  readonly version: number;
  readonly source: string;
  readonly checksum: string;
  readonly status: 'active' | 'superseded';
  readonly publishedBy: AuditActor;
  readonly publishedAt: string;
};

export type FlowTransition = {
  readonly id: number;
  readonly flowId: string;
  readonly catalogVersion: number;
  readonly from: FlowState;
  readonly to: FlowState;
  readonly stateVersion: number;
  readonly actor: AuditActor;
  readonly reason: string | null;
  readonly createdAt: string;
};

export class FlowNotFoundError extends Error {
  constructor(readonly flowId: string) {
    super(`Flow ${flowId} does not exist`);
    this.name = 'FlowNotFoundError';
  }
}

export class FlowStateError extends Error {
  constructor(
    readonly flowId: string,
    readonly from: FlowState,
    readonly to: FlowState,
  ) {
    super(`Flow ${flowId} cannot move from ${from} to ${to}`);
    this.name = 'FlowStateError';
  }
}

export class FlowReservedIdError extends Error {
  constructor(readonly flowId: string) {
    super(`Flow ID ${flowId} is reserved and cannot be reused`);
    this.name = 'FlowReservedIdError';
  }
}

export class CatalogVersionConflictError extends Error {
  constructor(readonly version: number) {
    super(`Flow catalog version ${version} was already published with different content`);
    this.name = 'CatalogVersionConflictError';
  }
}

export class FlowUnavailableError extends Error {
  constructor(
    readonly flowId: string,
    readonly state: FlowState,
  ) {
    super(`Flow ${flowId} is ${state}`);
    this.name = 'FlowUnavailableError';
  }
}

const FLOW_ID = /^[a-z0-9]+(?:[.-][a-z0-9-]+)*$/;

type DefinitionRow = {
  flow_id: string;
  catalog_version: number;
  state: FlowState;
  state_version: number;
  reason: string | null;
  reserved: boolean;
  updated_at: unknown;
};

type VersionRow = {
  version: number;
  source: string;
  checksum: string;
  status: 'active' | 'superseded';
  published_by_kind: string;
  published_by_id: string;
  published_at: unknown;
};

type TransitionRow = {
  id: unknown;
  flow_id: string;
  catalog_version: number;
  from_state: FlowState;
  to_state: FlowState;
  state_version: number;
  actor_kind: string;
  actor_id: string;
  reason: string | null;
  created_at: unknown;
};

function definition(row: DefinitionRow): FlowDefinition {
  return {
    id: row.flow_id,
    catalogVersion: row.catalog_version,
    state: row.state,
    stateVersion: row.state_version,
    reason: row.reason,
    reserved: row.reserved,
    updatedAt: asIso(row.updated_at),
  };
}

function version(row: VersionRow): CatalogVersion {
  return {
    version: row.version,
    source: row.source,
    checksum: row.checksum,
    status: row.status,
    publishedBy: { kind: row.published_by_kind as AuditActor['kind'], id: row.published_by_id },
    publishedAt: asIso(row.published_at),
  };
}

function transition(row: TransitionRow): FlowTransition {
  return {
    id: asNumber(row.id),
    flowId: row.flow_id,
    catalogVersion: row.catalog_version,
    from: row.from_state,
    to: row.to_state,
    stateVersion: row.state_version,
    actor: { kind: row.actor_kind as AuditActor['kind'], id: row.actor_id },
    reason: row.reason,
    createdAt: asIso(row.created_at),
  };
}

/**
 * The versioned Flow catalog and its lifecycle.
 *
 * Publishing a new catalog revision never changes a Flow's state: activation,
 * suspension and retirement are explicit transitions, each recorded once in
 * `flow_transitions` with the actor and reason. A retired ID is reserved
 * forever, so a later catalog cannot quietly reintroduce it.
 */
export class FlowCatalog {
  constructor(private readonly db: SqlDatabase) {}

  /**
   * Publishes one catalog revision and registers its Flows (initially
   * disabled). Publishing the same version and content twice is a no-op.
   */
  async publish(input: {
    version: number;
    source: string;
    flows: readonly string[];
    actor: AuditActor;
  }): Promise<{ version: number; checksum: string; created: boolean }> {
    if (!Number.isSafeInteger(input.version) || input.version <= 0)
      throw new Error('Flow catalog version must be a positive integer');
    if (typeof input.source !== 'string' || input.source.trim() === '')
      throw new Error('Flow catalog source must not be empty');
    const ids = [...input.flows];
    if (new Set(ids).size !== ids.length) throw new Error('Flow catalog has a duplicate Flow ID');
    for (const id of ids) {
      if (!FLOW_ID.test(id)) throw new Error(`Invalid Flow ID: ${id}`);
    }
    // The checksum covers the whole revision: the source text and its Flow
    // membership. Republishing a version with a different Flow list is a
    // conflict, not a silent no-op.
    const checksum = createHash('sha256')
      .update(JSON.stringify({ source: input.source, flows: [...ids].sort() }))
      .digest('hex');
    return await this.db.transaction(async (db) => {
      const existing = await db.query<VersionRow>(
        'SELECT version, source, checksum, status, published_by_kind, published_by_id, published_at FROM flow_catalog_versions WHERE version = $1',
        [input.version],
      );
      if (existing[0]) {
        if (existing[0].checksum !== checksum) throw new CatalogVersionConflictError(input.version);
        return { version: input.version, checksum, created: false };
      }
      const reserved = await db.query<{ flow_id: string }>(
        'SELECT flow_id FROM flow_reserved_ids WHERE flow_id = ANY($1::text[])',
        [ids],
      );
      if (reserved[0]) throw new FlowReservedIdError(reserved[0].flow_id);
      const retired = await db.query<{ flow_id: string }>(
        "SELECT flow_id FROM flow_definitions WHERE flow_id = ANY($1::text[]) AND state = 'retired'",
        [ids],
      );
      if (retired[0]) throw new FlowReservedIdError(retired[0].flow_id);

      await db.query(
        "UPDATE flow_catalog_versions SET status = 'superseded' WHERE status = 'active'",
      );
      await db.query(
        `INSERT INTO flow_catalog_versions
           (version, source, checksum, status, published_by_kind, published_by_id)
         VALUES ($1, $2, $3, 'active', $4, $5)`,
        [input.version, input.source, checksum, input.actor.kind, input.actor.id],
      );
      for (const id of ids) {
        await db.query(
          `INSERT INTO flow_definitions (flow_id, catalog_version)
           VALUES ($1, $2)
           ON CONFLICT (flow_id)
           DO UPDATE SET catalog_version = EXCLUDED.catalog_version, updated_at = now()`,
          [id, input.version],
        );
      }
      return { version: input.version, checksum, created: true };
    });
  }

  /**
   * Moves one Flow to another lifecycle state.
   *
   * enabled <-> disabled, and either -> retired. Retired is terminal. Asking
   * for the current state returns changed=false without a second audit row.
   */
  async transition(input: {
    flowId: string;
    to: FlowState;
    actor: AuditActor;
    reason?: string;
  }): Promise<{ changed: boolean; definition: FlowDefinition }> {
    return await this.db.transaction(async (db) => {
      const rows = await db.query<DefinitionRow>(
        `SELECT flow_id, catalog_version, state, state_version, reason, reserved, updated_at
           FROM flow_definitions WHERE flow_id = $1 FOR UPDATE`,
        [input.flowId],
      );
      const current = rows[0];
      if (!current) throw new FlowNotFoundError(input.flowId);
      if (current.state === input.to) {
        return { changed: false, definition: definition(current) };
      }
      const allowed =
        (current.state === 'disabled' && input.to === 'enabled') ||
        (current.state === 'enabled' && input.to === 'disabled') ||
        (current.state !== 'retired' && input.to === 'retired');
      if (!allowed) throw new FlowStateError(input.flowId, current.state, input.to);

      const updated = await db.query<DefinitionRow>(
        `UPDATE flow_definitions
            SET state = $2, state_version = state_version + 1, reason = $3, updated_at = now()
          WHERE flow_id = $1
          RETURNING flow_id, catalog_version, state, state_version, reason, reserved, updated_at`,
        [input.flowId, input.to, input.reason ?? null],
      );
      const next = updated[0]!;
      await db.query(
        `INSERT INTO flow_transitions
           (flow_id, catalog_version, from_state, to_state, state_version,
            actor_kind, actor_id, reason)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          input.flowId,
          next.catalog_version,
          current.state,
          input.to,
          next.state_version,
          input.actor.kind,
          input.actor.id,
          input.reason ?? null,
        ],
      );
      if (input.to === 'retired') {
        await db.query(
          `INSERT INTO flow_reserved_ids (flow_id, reason, reserved_by_kind, reserved_by_id)
           VALUES ($1, $2, $3, $4) ON CONFLICT (flow_id) DO NOTHING`,
          [input.flowId, input.reason ?? 'retired', input.actor.kind, input.actor.id],
        );
        await db.query('UPDATE flow_definitions SET reserved = true WHERE flow_id = $1', [
          input.flowId,
        ]);
      }
      return { changed: true, definition: definition(next) };
    });
  }

  /** Reserves a Flow ID that must never be published again. */
  async reserve(input: {
    flowId: string;
    reason: string;
    actor: AuditActor;
  }): Promise<{ reserved: boolean }> {
    return await this.db.transaction(async (db) => {
      const inserted = await db.query<{ flow_id: string }>(
        `INSERT INTO flow_reserved_ids (flow_id, reason, reserved_by_kind, reserved_by_id)
         VALUES ($1, $2, $3, $4) ON CONFLICT (flow_id) DO NOTHING
         RETURNING flow_id`,
        [input.flowId, input.reason, input.actor.kind, input.actor.id],
      );
      await db.query('UPDATE flow_definitions SET reserved = true WHERE flow_id = $1', [
        input.flowId,
      ]);
      return { reserved: inserted.length > 0 };
    });
  }

  async definition(flowId: string): Promise<FlowDefinition | undefined> {
    return await this.definitionIn(this.db, flowId);
  }

  private async definitionIn(db: Queryable, flowId: string): Promise<FlowDefinition | undefined> {
    const rows = await db.query<DefinitionRow>(
      `SELECT flow_id, catalog_version, state, state_version, reason, reserved, updated_at
         FROM flow_definitions WHERE flow_id = $1`,
      [flowId],
    );
    return rows[0] ? definition(rows[0]) : undefined;
  }

  /** Active catalog revision, or all revisions in order. */
  async versions(): Promise<CatalogVersion[]> {
    const rows = await this.db.query<VersionRow>(
      `SELECT version, source, checksum, status, published_by_kind, published_by_id, published_at
         FROM flow_catalog_versions ORDER BY version DESC`,
    );
    return rows.map(version);
  }

  async activeVersion(): Promise<CatalogVersion | undefined> {
    const rows = await this.db.query<VersionRow>(
      `SELECT version, source, checksum, status, published_by_kind, published_by_id, published_at
         FROM flow_catalog_versions WHERE status = 'active' LIMIT 1`,
    );
    return rows[0] ? version(rows[0]) : undefined;
  }

  async transitions(flowId: string): Promise<FlowTransition[]> {
    const rows = await this.db.query<TransitionRow>(
      `SELECT id, flow_id, catalog_version, from_state, to_state, state_version,
              actor_kind, actor_id, reason, created_at
         FROM flow_transitions WHERE flow_id = $1 ORDER BY id`,
      [flowId],
    );
    return rows.map(transition);
  }

  /** Throws unless the Flow exists and is enabled. */
  async requireEnabled(flowId: string, db?: Queryable): Promise<FlowDefinition> {
    const found = db ? await this.definitionIn(db, flowId) : await this.definition(flowId);
    if (!found) throw new FlowNotFoundError(flowId);
    if (found.state !== 'enabled') throw new FlowUnavailableError(flowId, found.state);
    return found;
  }
}
