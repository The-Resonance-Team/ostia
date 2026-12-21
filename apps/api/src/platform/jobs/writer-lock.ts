import type { SQL } from 'bun';

/**
 * The single-writer guard for background collection.
 *
 * Exactly one scheduler may write at a time. The guard is a PostgreSQL
 * session-level advisory lock under this name; the cutover pre-flight
 * (`scripts/cutover/preflight.mjs`, check `scheduler-writer`) counts its
 * holders and refuses a second one, so the name is a contract.
 */
export const COLLECTOR_LOCK = 'ostia:collector:writer';

const TRY_LOCK = `SELECT pg_try_advisory_lock(hashtext('${COLLECTOR_LOCK}')) AS acquired`;
const UNLOCK = `SELECT pg_advisory_unlock(hashtext('${COLLECTOR_LOCK}')) AS released`;

// Whether this very session still holds the lock. A session-level lock is freed
// by the server when its connection dies, and the holder is not told, so a
// long-lived writer asks instead of assuming. The classid/objid split is the
// one the cutover pre-flight uses (scripts/cutover/lib.mjs).
const HOLDS = `SELECT count(*)::int AS held FROM pg_locks
  WHERE locktype = 'advisory' AND granted AND objsubid = 1 AND pid = pg_backend_pid()
    AND classid::bigint = ((hashtext('${COLLECTOR_LOCK}')::bigint >> 32) & 4294967295)
    AND objid::bigint = (hashtext('${COLLECTOR_LOCK}')::bigint & 4294967295)`;

/** The slice of a reserved connection the lock needs. */
export type LockConnection = {
  unsafe(text: string): Promise<unknown>;
  release(): void | Promise<void>;
};

/** A held writer lock. Releasing twice is harmless. */
export type WriterLock = {
  /** True while this session still holds the lock; false once the connection is gone. */
  holds(): Promise<boolean>;
  release(): Promise<void>;
};

/**
 * Try to become the one writer. Returns null when another session holds the
 * lock, so the caller stays a reader and does not collect.
 *
 * The lock belongs to the session, so it lives on one connection for the whole
 * writer lifetime. It frees itself if the process or connection dies, which is
 * what makes a crashed writer replaceable without manual cleanup.
 */
export async function acquireWriterLock(connection: LockConnection): Promise<WriterLock | null> {
  const [row] = (await connection.unsafe(TRY_LOCK)) as { acquired: boolean }[];
  if (row?.acquired !== true) {
    await connection.release();
    return null;
  }
  let held = true;
  return {
    async holds() {
      if (!held) return false;
      try {
        const [row] = (await connection.unsafe(HOLDS)) as { held: number }[];
        return Number(row?.held) > 0;
      } catch {
        return false;
      }
    },
    async release() {
      if (!held) return;
      held = false;
      try {
        await connection.unsafe(UNLOCK);
      } catch {
        // A dead connection has already lost the lock; there is nothing to undo.
      } finally {
        await connection.release();
      }
    },
  };
}

/** Reserve a dedicated connection from the pool and try to become the writer. */
export async function acquireWriterLockFrom(sql: SQL): Promise<WriterLock | null> {
  const reserved = await sql.reserve();
  return acquireWriterLock(reserved as unknown as LockConnection);
}
