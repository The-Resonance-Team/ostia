import { SQL } from 'bun';

/**
 * The session advisory lock that names the one collector allowed to write.
 *
 * Exactly one scheduler process holds it while it collects. A second process
 * that cannot take it must exit without writing, which is what makes the
 * cutover safe: the old collector keeps the lock until it stops, and the new
 * one starts only after the lock is free.
 */
export const COLLECTOR_LOCK = 'ostia:collector:writer';

type Reserved = Awaited<ReturnType<SQL['reserve']>>;

export type CollectorLock = {
  /** The collector instance that holds the lock. */
  id: string;
  connection: Reserved;
  sql: SQL;
};

/** Tries to become the one collector; returns null when another one holds the lock. */
export async function acquireCollectorLock(url: string, id: string): Promise<CollectorLock | null> {
  const sql = new SQL(url, { max: 1 });
  const connection = await sql.reserve();
  try {
    const rows = (await connection.unsafe('SELECT pg_try_advisory_lock(hashtext($1)) AS acquired', [
      COLLECTOR_LOCK,
    ])) as { acquired: boolean }[];
    if (rows[0]?.acquired !== true) {
      await connection.release();
      await sql.close();
      return null;
    }
    return { id, connection, sql };
  } catch (error) {
    await connection.release();
    await sql.close();
    throw error;
  }
}

/** Stops one collector: releases the advisory lock and its connection. */
export async function releaseCollectorLock(lock: CollectorLock): Promise<void> {
  try {
    await lock.connection.unsafe('SELECT pg_advisory_unlock(hashtext($1))', [COLLECTOR_LOCK]);
  } finally {
    await lock.connection.release();
    await lock.sql.close();
  }
}

/**
 * Whether some collector currently holds the lock.
 *
 * The lock is exclusive, so a failed probe is proof that exactly one other
 * session owns it; a successful probe releases immediately and says none does.
 */
export async function collectorLockHeld(url: string): Promise<boolean> {
  const probe = await acquireCollectorLock(url, 'probe');
  if (probe === null) return true;
  await releaseCollectorLock(probe);
  return false;
}

/**
 * Runs one contention round: every contender tries at the same moment, holds
 * the lock for a moment when it wins, and releases.
 *
 * Returns the winners in start order. A correct exclusive lock has exactly one
 * winner per round, no matter how many contenders run concurrently.
 */
export async function contendOnce(
  url: string,
  contenders: number,
  holdMs: number,
): Promise<string[]> {
  const winners: string[] = [];
  await Promise.all(
    Array.from({ length: contenders }, async (_, index) => {
      const id = 'contender-' + (index + 1);
      const lock = await acquireCollectorLock(url, id);
      if (lock === null) return;
      winners.push(id);
      await new Promise((resolve) => setTimeout(resolve, holdMs));
      await releaseCollectorLock(lock);
    }),
  );
  return winners;
}
