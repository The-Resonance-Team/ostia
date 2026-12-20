import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { AuditLog } from '../../src/platform/audit/audit-log';
import { AuditOutbox, type AuditSink } from '../../src/platform/audit/audit-outbox';
import { SqlDatabase } from '../../src/platform/database';
import type { AuditActor } from '../../src/platform/identity/principal';
import { createTestDatabase, type TestDatabase } from '../support/postgres-platform';

const url = process.env.DATABASE_URL;
const WORKSPACE_A = '11111111-1111-4111-8111-111111111111';
const WORKSPACE_B = '22222222-2222-4222-8222-222222222222';
const ACTOR: AuditActor = { kind: 'operator_user', id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' };

function recordingSink(failFirst = false) {
  const deliveries: string[] = [];
  const unique = new Set<string>();
  let calls = 0;
  const sink: AuditSink = {
    name: 'test-sink',
    async deliver(event) {
      calls++;
      deliveries.push(event.eventKey);
      if (failFirst && calls === 1) throw new Error('sink unavailable');
      unique.add(event.eventKey);
    },
  };
  return { sink, deliveries, unique, calls: () => calls };
}

describe.skipIf(!url)('Audit pipeline against PostgreSQL', () => {
  let db: TestDatabase;
  let database: SqlDatabase;
  let audit: AuditLog;
  let outbox: AuditOutbox;

  // The outbox is tenant-scoped and forces row-level security, so a read
  // outside a Workspace transaction sees nothing unless the connected role
  // bypasses RLS (the CI superuser does, a local non-superuser does not).
  async function outboxRows(workspaceId: string, eventKey: string) {
    const rows = await db.withWorkspace(workspaceId, (tenant) =>
      tenant.unsafe<{
        attempts: number;
        delivered_at: string | null;
        payload: { metadata: Record<string, unknown> };
      }>('SELECT attempts, delivered_at, payload FROM audit_outbox WHERE event_key = $1', [
        eventKey,
      ]),
    );
    return rows[0];
  }

  beforeAll(async () => {
    db = await createTestDatabase(url!);
    await db.applyMigrations();
    await db.seed('0001_two_workspaces.sql');
    database = new SqlDatabase(db.url);
    audit = new AuditLog(database);
    outbox = new AuditOutbox(database);
  }, 120_000);

  afterAll(async () => {
    await database?.close();
    await db?.drop();
  }, 60_000);

  test('an event and its outbox row commit together and append once', async () => {
    const event = {
      workspaceId: WORKSPACE_A,
      eventKey: 'audit-test:once',
      actor: ACTOR,
      action: 'test.event',
      subject: 'subject-1',
      metadata: { attempt: 1 },
    };
    expect(await audit.record(event)).toEqual({ recorded: true });
    expect(await audit.record(event)).toEqual({ recorded: false });
    const rows = await db.withWorkspace(WORKSPACE_A, (tenant) =>
      tenant.unsafe<{ count: string }>(
        `SELECT
           (SELECT count(*) FROM audit_events WHERE event_key = $1)::int
           + (SELECT count(*) FROM audit_outbox WHERE event_key = $1)::int AS count`,
        [event.eventKey],
      ),
    );
    expect(Number(rows[0]!.count)).toBe(2);
  });

  test('metadata is redacted before it is stored or delivered', async () => {
    await audit.record({
      workspaceId: WORKSPACE_A,
      eventKey: 'audit-test:redact',
      actor: ACTOR,
      action: 'test.redact',
      metadata: {
        apiToken: 'fake-secret-token',
        nested: { password: 'fake-password' },
        note: 'visible',
      },
    });
    const rows = await db.withWorkspace(WORKSPACE_A, (tenant) =>
      tenant.unsafe<{ metadata: Record<string, unknown> }>(
        'SELECT metadata FROM audit_events WHERE event_key = $1',
        ['audit-test:redact'],
      ),
    );
    expect(rows[0]!.metadata).toMatchObject({
      apiToken: '[REDACTED]',
      nested: { password: '[REDACTED]' },
      note: 'visible',
    });
    const outboxRow = await outboxRows(WORKSPACE_A, 'audit-test:redact');
    expect(JSON.stringify(outboxRow)).not.toContain('fake-secret-token');
    expect(JSON.stringify(outboxRow)).not.toContain('fake-password');
  });

  test('a failed delivery is retried and does not lose the event', async () => {
    // Drain earlier events so the failing sink sees exactly this one.
    await outbox.dispatch(recordingSink().sink, { worker: 'dispatcher-0', leaseSeconds: 5 });
    await audit.record({
      workspaceId: WORKSPACE_A,
      eventKey: 'audit-test:retry',
      actor: ACTOR,
      action: 'test.retry',
    });
    const recorder = recordingSink(true);
    const first = await outbox.dispatch(recorder.sink, {
      worker: 'dispatcher-1',
      retryDelaySeconds: 0,
      leaseSeconds: 5,
    });
    expect(first.failed).toBe(1);
    expect((await outboxRows(WORKSPACE_A, 'audit-test:retry'))?.attempts).toBe(1);
    expect((await outboxRows(WORKSPACE_A, 'audit-test:retry'))?.delivered_at).toBeNull();

    const second = await outbox.dispatch(recorder.sink, {
      worker: 'dispatcher-2',
      retryDelaySeconds: 0,
      leaseSeconds: 5,
    });
    expect(second.delivered).toBeGreaterThanOrEqual(1);
    expect((await outboxRows(WORKSPACE_A, 'audit-test:retry'))?.delivered_at).not.toBeNull();
    expect(recorder.unique.has('audit-test:retry')).toBe(true);
  });

  test('a duplicate delivery is expected and deduplicated by the sink', async () => {
    await audit.record({
      workspaceId: WORKSPACE_B,
      eventKey: 'audit-test:duplicate',
      actor: ACTOR,
      action: 'test.duplicate',
    });
    const recorder = recordingSink();
    await outbox.dispatch(recorder.sink, { worker: 'dispatcher-3', leaseSeconds: 5 });
    // Simulate a crash after delivery, before the delivered mark.
    await db.withWorkspace(WORKSPACE_B, (tenant) =>
      tenant.unsafe(
        `UPDATE audit_outbox SET delivered_at = NULL, claimed_by = NULL, claimed_until = NULL
          WHERE event_key = 'audit-test:duplicate'`,
      ),
    );
    await outbox.dispatch(recorder.sink, { worker: 'dispatcher-4', leaseSeconds: 5 });
    expect(recorder.deliveries.filter((key) => key === 'audit-test:duplicate')).toHaveLength(2);
    expect(recorder.unique.has('audit-test:duplicate')).toBe(true);
  });

  test('an append inside a rolled-back transaction leaves no audit row', async () => {
    await expect(
      database.withWorkspace(WORKSPACE_A, async (tenant) => {
        await audit.append(tenant, {
          workspaceId: WORKSPACE_A,
          eventKey: 'audit-test:rollback',
          actor: ACTOR,
          action: 'test.rollback',
        });
        throw new Error('state change failed');
      }),
    ).rejects.toThrow('state change failed');
    const rows = await db.withWorkspace(WORKSPACE_A, (tenant) =>
      tenant.unsafe<{ count: string }>(
        "SELECT count(*)::int AS count FROM audit_events WHERE event_key = 'audit-test:rollback'",
      ),
    );
    expect(Number(rows[0]!.count)).toBe(0);
  });
});
