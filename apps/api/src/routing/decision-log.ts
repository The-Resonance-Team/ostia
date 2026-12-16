import type { DecisionPage, DecisionQuery } from '@ostia/contracts';
import { Database } from 'bun:sqlite';
import { type OnModuleDestroy, Optional } from '@nestjs/common';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { RedactionService } from '../credentials/redaction.service';
import type { Capability } from '../providers/capability';
import type { ProviderName } from '../providers/provider';
import {
  ROUTING_OUTCOMES,
  ROUTING_REASONS,
  type NewRoutingDecision,
  type RoutingDecision,
} from './routing-decision';

export const DECISION_LOG = 'DECISION_LOG';

/**
 * The durable decision log, in SQLite (`bun:sqlite`, built into Bun).
 *
 * SQLite was chosen over a JSON file because the log is append-only and read
 * by the dashboard while the API writes to it: SQLite gives safe concurrent
 * reads, an ordered query with `LIMIT`, and no whole-file rewrite per entry.
 * The database lives next to the quota counter under `CONTROL_DATA_DIR`.
 *
 * `detail` is free text from a Provider error, so it is redacted before it is
 * stored when a RedactionService is available: the log outlives the request
 * and is read back by the dashboard.
 */
export class DecisionLog implements OnModuleDestroy {
  private readonly db: Database;

  constructor(
    filePath: string,
    @Optional() private readonly redaction?: RedactionService,
  ) {
    if (filePath !== ':memory:') mkdirSync(dirname(filePath), { recursive: true });
    this.db = new Database(filePath, { create: true });
    this.db.run(`
      CREATE TABLE IF NOT EXISTS routing_decisions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        provider TEXT,
        account TEXT,
        capability TEXT NOT NULL,
        reason TEXT NOT NULL CHECK (reason IN ('pinned', 'highest-headroom', 'fallback')),
        headroom_percent REAL,
        outcome TEXT NOT NULL CHECK (outcome IN ('sent', 'failed')),
        detail TEXT,
        created_at TEXT NOT NULL
      )
    `);
    // A log written before the Account dimension keeps its rows: the column
    // is added in place and old decisions read back with a null account.
    const columns = this.db.prepare('PRAGMA table_info(routing_decisions)').all() as {
      name: string;
    }[];
    if (!columns.some(({ name }) => name === 'account')) {
      this.db.run('ALTER TABLE routing_decisions ADD COLUMN account TEXT');
    }
    for (const [name, definition] of [
      ['request_id', 'TEXT'],
      ['operation', 'TEXT'],
      ['final', 'INTEGER NOT NULL DEFAULT 1'],
    ]) {
      if (!columns.some((column) => column.name === name)) {
        this.db.run(`ALTER TABLE routing_decisions ADD COLUMN ${name} ${definition}`);
      }
    }
    this.db.run(
      'CREATE INDEX IF NOT EXISTS routing_decisions_request ON routing_decisions (request_id, id)',
    );
    this.db.run(
      'CREATE INDEX IF NOT EXISTS routing_decisions_created_at ON routing_decisions (created_at DESC)',
    );
  }

  /** Appends one decision and returns it with its id and timestamp. */
  append(decision: NewRoutingDecision, createdAt = new Date()): RoutingDecision {
    const row = this.db
      .prepare(
        `INSERT INTO routing_decisions
           (provider, account, capability, reason, headroom_percent, outcome, detail, created_at,
            request_id, operation, final)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
      )
      .get(
        decision.provider,
        decision.account,
        decision.capability,
        decision.reason,
        decision.headroomPercent,
        decision.outcome,
        decision.detail === null
          ? null
          : (this.redaction?.redact(decision.detail) ?? decision.detail),
        createdAt.toISOString(),
        decision.requestId ?? null,
        decision.operation ?? null,
        decision.final === false ? 0 : 1,
      ) as DecisionRow;
    return toDecision(row);
  }

  /** The most recent decisions first. */
  list(limit = 50): RoutingDecision[] {
    const rows = this.db
      .prepare('SELECT * FROM routing_decisions ORDER BY id DESC LIMIT ?')
      .all(Math.max(1, Math.min(limit, 500))) as DecisionRow[];
    return rows.map(toDecision);
  }

  page(query: DecisionQuery): DecisionPage {
    const conditions = [
      ['id < ?', query.before],
      ['created_at >= ?', query.from],
      ['created_at <= ?', query.to],
      ['provider = ?', query.provider],
      ['account = ?', query.account],
      ['capability = ?', query.capability],
      ['outcome = ?', query.outcome],
    ] as const;
    const filters = conditions.filter((entry) => entry[1] !== undefined);
    const where = filters.length ? `WHERE ${filters.map(([clause]) => clause).join(' AND ')}` : '';
    const limit = query.limit ?? 50;
    const rows = this.db
      .prepare(`SELECT * FROM routing_decisions ${where} ORDER BY id DESC LIMIT ?`)
      .all(...filters.map(([, value]) => value ?? null), limit + 1) as DecisionRow[];
    const decisions = rows.slice(0, limit).map(toDecision);
    return { decisions, nextBefore: rows.length > limit ? decisions.at(-1)!.id : null };
  }

  trace(requestId: string | number): RoutingDecision[] {
    const column = typeof requestId === 'number' ? 'id' : 'request_id';
    const rows = this.db
      .prepare(`SELECT * FROM routing_decisions WHERE ${column} = ? ORDER BY id`)
      .all(requestId) as DecisionRow[];
    return rows.map(toDecision);
  }

  close(): void {
    this.db.close();
  }

  /** Closes the database when the application shuts down, so the file is released. */
  onModuleDestroy(): void {
    this.close();
  }
}

type DecisionRow = {
  id: number;
  provider: ProviderName | null;
  account: string | null;
  capability: Capability;
  reason: (typeof ROUTING_REASONS)[number];
  headroom_percent: number | null;
  outcome: (typeof ROUTING_OUTCOMES)[number];
  detail: string | null;
  created_at: string;
  request_id: string | null;
  operation: RoutingDecision['operation'];
  final: number;
};

function toDecision(row: DecisionRow): RoutingDecision {
  return {
    id: row.id,
    provider: row.provider,
    account: row.account,
    capability: row.capability,
    reason: row.reason,
    headroomPercent: row.headroom_percent,
    outcome: row.outcome,
    detail: row.detail,
    createdAt: row.created_at,
    ...(row.request_id
      ? { requestId: row.request_id, operation: row.operation, final: row.final === 1 }
      : {}),
  };
}
