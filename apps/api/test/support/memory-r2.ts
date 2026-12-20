import type { AuditEventInput } from '../../src/platform/audit/audit-log';
import type {
  R2KeyLifecyclePatch,
  R2KeyRecord,
  R2KeyStore,
  R2TokenIntentInput,
  R2TokenIntentPatch,
  R2TokenIntentRecord,
} from '../../src/modules/cloudflare/products/r2-key-store';

/**
 * In-memory R2 grant store for tests that do not need PostgreSQL.
 *
 * `updateLifecycle` follows the real store's presence semantics: a patch key set
 * to undefined clears the nullable field, an absent key is left alone.
 */
export class MemoryR2KeyStore implements R2KeyStore {
  rows: R2KeyRecord[] = [];
  intents: R2TokenIntentRecord[] = [];
  /** Makes the next insert fail, to prove a token is not leaked with no record. */
  failInsert = false;
  /**
   * Runs once before the next lifecycle write applies, so a test can interleave
   * another operation inside the read-then-write window it is proving.
   */
  beforeUpdate?: (patch: R2KeyLifecyclePatch) => Promise<void>;

  async insert(record: R2KeyRecord) {
    if (this.failInsert) {
      this.failInsert = false;
      throw new Error('key store unavailable');
    }
    const stored = { ...record, version: record.version ?? 1 };
    this.rows.push(stored);
    return stored;
  }

  async get(workspaceId: string, id: string) {
    return this.rows.find((row) => row.workspaceId === workspaceId && row.id === id);
  }

  async list(workspaceId: string) {
    return this.rows.filter((row) => row.workspaceId === workspaceId);
  }

  async updateLifecycle(
    workspaceId: string,
    id: string,
    expectedVersion: number,
    patch: R2KeyLifecyclePatch,
  ) {
    const hook = this.beforeUpdate;
    this.beforeUpdate = undefined;
    await hook?.(patch);
    const index = this.rows.findIndex((row) => row.workspaceId === workspaceId && row.id === id);
    if (index < 0) return undefined;
    const row = this.rows[index]!;
    if (row.version !== expectedVersion) return undefined;
    const next = { ...row, version: row.version + 1 } as Record<string, unknown>;
    for (const [field, value] of Object.entries(patch)) {
      if (value === undefined) delete next[field];
      else next[field] = value;
    }
    this.rows[index] = next as unknown as R2KeyRecord;
    return next as unknown as R2KeyRecord;
  }

  async findByAccessKeyId(workspaceId: string, accessKeyId: string) {
    return this.rows
      .filter((row) => row.workspaceId === workspaceId && row.accessKeyId === accessKeyId)
      .sort((a, b) => b.keyVersion - a.keyVersion)[0];
  }

  async saveIntent(value: R2TokenIntentInput) {
    const now = new Date().toISOString();
    const record: R2TokenIntentRecord = { ...value, createdAt: now, updatedAt: now, version: 1 };
    this.intents.push(record);
    return record;
  }

  async getIntent(workspaceId: string, id: string) {
    return this.intents.find((row) => row.workspaceId === workspaceId && row.id === id);
  }

  async listIntents(workspaceId: string, status?: 'pending' | 'unresolved') {
    return this.intents.filter(
      (row) => row.workspaceId === workspaceId && (status === undefined || row.status === status),
    );
  }

  async updateIntent(
    workspaceId: string,
    id: string,
    expectedVersion: number,
    patch: R2TokenIntentPatch,
  ) {
    const index = this.intents.findIndex((row) => row.workspaceId === workspaceId && row.id === id);
    if (index < 0) return undefined;
    const row = this.intents[index]!;
    if (row.version !== expectedVersion) return undefined;
    const next = {
      ...row,
      ...(patch.status !== undefined && { status: patch.status }),
      updatedAt: new Date().toISOString(),
      version: row.version + 1,
    } as Record<string, unknown>;
    if ('error' in patch) {
      if (patch.error === undefined) delete next.error;
      else next.error = patch.error;
    }
    this.intents[index] = next as unknown as R2TokenIntentRecord;
    return next as unknown as R2TokenIntentRecord;
  }

  async clearIntent(workspaceId: string, id: string) {
    this.intents = this.intents.filter(
      (row) => !(row.workspaceId === workspaceId && row.id === id),
    );
  }
}

/** Collects the audit events a grant lifecycle would write. */
export class MemoryAuditor {
  events: AuditEventInput[] = [];
  /** Makes the next record fail, to prove a grant is never active without its audit. */
  failNext = false;

  async record(event: AuditEventInput) {
    if (this.failNext) {
      this.failNext = false;
      throw new Error('audit unavailable');
    }
    this.events.push(event);
    return { recorded: true };
  }
}
