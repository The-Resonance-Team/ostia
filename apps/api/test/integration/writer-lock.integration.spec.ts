import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { SQL } from 'bun';
import { acquireWriterLockFrom, COLLECTOR_LOCK } from '../../src/platform/jobs/writer-lock';

const url = process.env.DATABASE_URL;

// The same query the cutover pre-flight uses (scripts/cutover/lib.mjs): an
// advisory bigint key is stored as its high and low 32 bits in classid/objid.
const COUNT_HOLDERS = `SELECT count(*)::int AS holders FROM pg_locks
  WHERE locktype = 'advisory' AND granted AND objsubid = 1
    AND classid::bigint = ((hashtext('${COLLECTOR_LOCK}')::bigint >> 32) & 4294967295)
    AND objid::bigint = (hashtext('${COLLECTOR_LOCK}')::bigint & 4294967295)`;

// Local runs without a database skip instead of pretending to pass.
describe.skipIf(!url)('scheduler writer lock against PostgreSQL', () => {
  let first: SQL;
  let second: SQL;

  beforeAll(() => {
    first = new SQL(url!, { max: 3 });
    second = new SQL(url!, { max: 3 });
  });

  afterAll(async () => {
    await first.close();
    await second.close();
  });

  const holders = async () =>
    Number(((await first.unsafe(COUNT_HOLDERS)) as { holders: number }[])[0]?.holders);

  test('exactly one of two schedulers becomes the writer, and release hands off', async () => {
    expect(await holders()).toBe(0);
    const writer = await acquireWriterLockFrom(first);
    expect(writer).not.toBeNull();
    expect(await holders()).toBe(1);

    // A second scheduler is refused while the first holds the lock.
    expect(await acquireWriterLockFrom(second)).toBeNull();
    expect(await holders()).toBe(1);

    await writer!.release();
    expect(await holders()).toBe(0);

    // The handoff: after release the other scheduler takes over.
    const next = await acquireWriterLockFrom(second);
    expect(next).not.toBeNull();
    expect(await holders()).toBe(1);
    await next!.release();
  });

  test('a writer that dies frees the lock without a release call', async () => {
    const doomed = new SQL(url!, { max: 2 });
    expect(await acquireWriterLockFrom(doomed)).not.toBeNull();
    expect(await holders()).toBe(1);
    await doomed.close();
    // The server notices the closed session; allow it a moment.
    for (let i = 0; i < 20 && (await holders()) !== 0; i += 1) await Bun.sleep(50);
    expect(await holders()).toBe(0);
  });

  test('holds() follows the lock: true while held, false once the server ends the session', async () => {
    const victim = new SQL(url!, { max: 2 });
    const lock = await acquireWriterLockFrom(victim);
    expect(lock).not.toBeNull();
    expect(await lock!.holds()).toBe(true);

    // Another session ends the holder's backend, as a failover or a restart would.
    const [row] = (await first.unsafe(
      `SELECT pid FROM pg_locks
        WHERE locktype = 'advisory' AND granted AND objsubid = 1
          AND classid::bigint = ((hashtext('${COLLECTOR_LOCK}')::bigint >> 32) & 4294967295)
          AND objid::bigint = (hashtext('${COLLECTOR_LOCK}')::bigint & 4294967295)`,
    )) as { pid: number }[];
    await first.unsafe('SELECT pg_terminate_backend($1)', [row!.pid]);
    for (let i = 0; i < 20 && (await holders()) !== 0; i += 1) await Bun.sleep(50);

    expect(await lock!.holds()).toBe(false);
    await lock!.release();
    await victim.close().catch(() => undefined);
    expect(await holders()).toBe(0);
  });
});
