import { describe, expect, test } from 'bun:test';
import { acquireWriterLock, COLLECTOR_LOCK, type LockConnection } from '../src/scheduler-lock';

function fakeConnection(acquired: boolean) {
  const calls: string[] = [];
  let released = 0;
  const connection: LockConnection = {
    async unsafe(text) {
      calls.push(text);
      return [{ acquired, released: true }];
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
});
