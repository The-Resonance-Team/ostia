import { describe, expect, test } from 'bun:test';
import type { SqlDatabase } from '../../platform/database';
import { CollectorScheduler } from './collector-scheduler';
import type { WorkspaceCollector } from './workspace-collector';

/** A database whose writer lock is always granted and whose Workspaces are fixed. */
function fakeDatabase(workspaces: string[]) {
  let locksTaken = 0;
  const database = {
    query: async () => workspaces.map((id) => ({ id })),
    raw: () => ({
      reserve: async () => ({
        unsafe: async (text: string) =>
          text.includes('pg_try_advisory_lock')
            ? [{ acquired: true }]
            : [{ held: 1, released: true }],
        release() {
          locksTaken -= 1;
        },
      }),
    }),
  } as unknown as SqlDatabase;
  // Counted on acquisition so a test can see the lock handed back.
  const reserve = (database.raw() as unknown as { reserve: () => Promise<unknown> }).reserve;
  (database as unknown as { raw: () => unknown }).raw = () => ({
    reserve: async () => {
      locksTaken += 1;
      return reserve();
    },
  });
  return { database, locks: () => locksTaken };
}

describe('CollectorScheduler timer', () => {
  test('measures at start and on every interval, and stops when the app stops', async () => {
    const seen: string[] = [];
    const collector = {
      collect: async (id: string) => {
        seen.push(id);
        return [];
      },
    } as unknown as WorkspaceCollector;
    const { database } = fakeDatabase(['ws-1']);
    const scheduler = new CollectorScheduler(database, collector, {
      enabled: true,
      intervalMs: 30,
    });

    scheduler.onModuleInit();
    await Bun.sleep(130);
    await scheduler.onModuleDestroy();
    const measured = seen.length;
    // The start tick plus several intervals.
    expect(measured).toBeGreaterThanOrEqual(3);

    await Bun.sleep(100);
    expect(seen.length).toBe(measured);
  });

  test('a disabled scheduler measures nothing', async () => {
    let calls = 0;
    const collector = {
      collect: async () => {
        calls += 1;
        return [];
      },
    } as unknown as WorkspaceCollector;
    const { database, locks } = fakeDatabase(['ws-1']);
    const scheduler = new CollectorScheduler(database, collector, {
      enabled: false,
      intervalMs: 10,
    });
    scheduler.onModuleInit();
    await Bun.sleep(60);
    await scheduler.onModuleDestroy();
    expect(calls).toBe(0);
    expect(locks()).toBe(0);
  });

  test('stopping between Workspaces leaves the rest unmeasured and gives the lock back', async () => {
    const seen: string[] = [];
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const collector = {
      collect: async (id: string) => {
        seen.push(id);
        if (id === 'ws-1') await gate;
        return [];
      },
    } as unknown as WorkspaceCollector;
    const { database, locks } = fakeDatabase(['ws-1', 'ws-2', 'ws-3']);
    const scheduler = new CollectorScheduler(database, collector, {
      enabled: true,
      intervalMs: 60_000,
    });

    scheduler.onModuleInit();
    await Bun.sleep(40);
    expect(locks()).toBe(1);
    const stopped = scheduler.onModuleDestroy();
    release();
    await stopped;

    expect(seen).toEqual(['ws-1']);
    // The one reserved connection was handed back.
    expect(locks()).toBe(0);
  });
});
