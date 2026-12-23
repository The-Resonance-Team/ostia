import { describe, expect, test } from 'bun:test';
import { acquireWriterLock, COLLECTOR_LOCK, type LockConnection } from './writer-lock';

function fakeConnection(acquired: boolean, options: { held?: number; dead?: boolean } = {}) {
  const calls: string[] = [];
  let released = 0;
  const connection: LockConnection = {
    async unsafe(text) {
      calls.push(text);
      if (options.dead && !text.includes('pg_try_advisory_lock'))
        throw new Error('connection closed');
      return [{ acquired, released: true, held: options.held ?? 1 }];
    },
    release() {
      released += 1;
    },
  };
  return { connection, calls, released: () => released };
}

describe('scheduler writer lock', () => {
  test('uses the lock name the cutover pre-flight probes', () => {
    expect(COLLECTOR_LOCK).toBe('ostia:collector:writer');
  });

  test('a refused lock returns null and gives the connection back', async () => {
    const { connection, released } = fakeConnection(false);
    expect(await acquireWriterLock(connection)).toBeNull();
    expect(released()).toBe(1);
  });

  test('a held lock keeps its connection until released, and release is idempotent', async () => {
    const { connection, calls, released } = fakeConnection(true);
    const lock = await acquireWriterLock(connection);
    expect(lock).not.toBeNull();
    expect(released()).toBe(0);
    await lock!.release();
    await lock!.release();
    expect(released()).toBe(1);
    expect(calls.filter((text) => text.includes('pg_advisory_unlock'))).toHaveLength(1);
  });

  test('holds() reports a live lock, a lock the server freed, and a released one', async () => {
    const live = await acquireWriterLock(fakeConnection(true, { held: 1 }).connection);
    expect(await live!.holds()).toBe(true);

    // The server dropped the lock without telling the holder.
    const freed = await acquireWriterLock(fakeConnection(true, { held: 0 }).connection);
    expect(await freed!.holds()).toBe(false);

    // The connection itself died: holds() answers false instead of throwing.
    const dead = await acquireWriterLock(fakeConnection(true, { dead: true }).connection);
    expect(await dead!.holds()).toBe(false);
    await dead!.release();

    await live!.release();
    expect(await live!.holds()).toBe(false);
  });

  test('releasing a lock whose connection died still gives the connection back', async () => {
    const { connection, released } = fakeConnection(true, { dead: true });
    const lock = await acquireWriterLock(connection);
    await lock!.release();
    expect(released()).toBe(1);
  });
});
