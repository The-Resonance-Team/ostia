import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AuditLog } from '../../src/platform/audit/audit-log';
import { CredentialStore } from '../../src/platform/credentials/credential-store';
import { EnvKeyring } from '../../src/platform/credentials/keyring';
import { SqlDatabase } from '../../src/platform/database';
import { JobQueue } from '../../src/platform/jobs/job-queue';
import { QuotaAdmission } from '../../src/platform/quota/quota-admission';
import { SessionStore } from '../../src/platform/identity/session-store';
import type { AuditActor } from '../../src/platform/identity/principal';
import { WorkspaceStore } from '../../src/platform/workspaces/workspace-store';
import { createTestDatabase, type TestDatabase } from '../support/postgres-platform';

const url = process.env.DATABASE_URL;
const WORKSPACE_A = '11111111-1111-4111-8111-111111111111';
const WORKSPACE_B = '22222222-2222-4222-8222-222222222222';
const ACTOR: AuditActor = { kind: 'operator_user', id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' };
const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const CONTRACT = join(
  REPO_ROOT,
  'packages/db/migrations/contract/0005_contract_audit_event_key.sql',
);

describe.skipIf(!url)('Expand/contract migration against PostgreSQL', () => {
  let db: TestDatabase;
  let database: SqlDatabase;

  // audit_events forces row-level security, so a global count is the sum of
  // each Workspace's own view: a raw SELECT only sees every row when the
  // connected role bypasses RLS (the CI superuser does, a local
  // non-superuser does not). The explicit workspace predicate keeps the sum a
  // partition when RLS is bypassed: without it a privileged role would see
  // every row from each Workspace and count the table once per Workspace.
  async function auditCounts() {
    const workspaces = (await db.sql.unsafe('SELECT id FROM workspaces')) as Array<{ id: string }>;
    const counts = { total: 0, keyed: 0, missing: 0 };
    for (const { id } of workspaces) {
      const [row] = await db.withWorkspace(id, (tenant) =>
        tenant.unsafe<{ total: string; keyed: string; missing: string }>(
          `SELECT count(*)::int AS total, count(event_key)::int AS keyed,
                  count(*) FILTER (WHERE event_key IS NULL)::int AS missing
             FROM audit_events
            WHERE workspace_id = $1`,
          [id],
        ),
      );
      counts.total += Number(row!.total);
      counts.keyed += Number(row!.keyed);
      counts.missing += Number(row!.missing);
    }
    return counts;
  }

  beforeAll(async () => {
    db = await createTestDatabase(url!);
    await db.applyMigrations();
    await db.seed('0001_two_workspaces.sql');
    database = new SqlDatabase(db.url);
  }, 120_000);

  afterAll(async () => {
    await database?.close();
    await db?.drop();
  }, 60_000);

  test('the previous app keeps working over the expanded schema', async () => {
    const workspaces = new WorkspaceStore(database, 'ostia.test');
    const onboarded = await workspaces.onboard({
      identity: {
        issuer: 'https://idp.ostia.test',
        subject: 'rollback-user',
        email: 'rollback@example.test',
      },
      workspaceName: 'Rollback Workspace',
    });

    const sessions = new SessionStore(database);
    const { token } = await sessions.createSession({
      workspaceId: onboarded.workspaceId,
      userId: onboarded.userId,
      host: onboarded.host,
      ttlSeconds: 60,
    });
    expect(
      await sessions.findSession({
        token,
        workspaceId: onboarded.workspaceId,
        host: onboarded.host,
      }),
    ).toBeDefined();

    const credentials = new CredentialStore(
      database,
      new EnvKeyring(new Map([['v1', Buffer.alloc(32, 7)]]), 'v1'),
    );
    await credentials.put(
      {
        workspaceId: onboarded.workspaceId,
        provider: 'cloudflare',
        account: 'default',
        capability: 'storage',
        field: 'apiToken',
      },
      'fake-rollback-secret',
      ACTOR,
    );

    // The old audit writer does not know event_key: the expanded default
    // fills it, so the insert still succeeds.
    const [row] = await db.withWorkspace(onboarded.workspaceId, (tenant) =>
      tenant.unsafe<{ event_key: string | null }>(
        `INSERT INTO audit_events (workspace_id, actor_kind, actor_id, action, subject, metadata)
         VALUES ($1, 'operator_user', $2, 'legacy.write', 'legacy', '{"legacy":true}'::jsonb)
         RETURNING event_key`,
        [onboarded.workspaceId, ACTOR.id],
      ),
    );
    expect(row!.event_key).toMatch(/^audit:/);
    const counts = await auditCounts();
    expect(counts.missing).toBe(0);
  });

  test('new tables are tenant-isolated under row-level security', async () => {
    const audit = new AuditLog(database);
    const quota = new QuotaAdmission(database, audit);
    const jobs = new JobQueue(database, audit);
    const window = {
      kind: 'fixed' as const,
      startsAt: '2026-12-01T00:00:00.000Z',
      endsAt: '2027-01-01T00:00:00.000Z',
    };
    for (const workspaceId of [WORKSPACE_A, WORKSPACE_B]) {
      await quota.recordSnapshot({
        workspaceId,
        scope: 'rls.scope',
        metric: 'requests',
        unit: 'requests',
        window,
        limit: 10,
        used: 0,
        observedAt: '2026-12-16T07:55:00.000Z',
        expiresAt: '2026-12-16T09:00:00.000Z',
        source: 'test',
        revision: 'rls-1',
      });
      await quota.admit({
        workspaceId,
        scope: 'rls.scope',
        metric: 'requests',
        unit: 'requests',
        window,
        amount: 1,
        attemptId: `rls-${workspaceId}`,
        now: Date.parse('2026-12-16T08:00:00.000Z'),
      });
      await jobs.enqueue({
        workspaceId,
        kind: 'test.rls',
        idempotencyKey: `rls-${workspaceId}`,
        actor: ACTOR,
      });
    }

    await db.createAppRole();
    await db.sql.begin(async (tx) => {
      await tx.unsafe('SET LOCAL ROLE ostia_app');
      await tx.unsafe("SELECT set_config('app.workspace_id', $1, true)", [WORKSPACE_A]);
      const admissions = (await tx.unsafe('SELECT workspace_id FROM quota_admissions')) as Array<{
        workspace_id: string;
      }>;
      expect(admissions.length).toBeGreaterThan(0);
      expect(admissions.every((row) => row.workspace_id === WORKSPACE_A)).toBe(true);
      const jobRows = (await tx.unsafe('SELECT workspace_id FROM jobs')) as Array<{
        workspace_id: string;
      }>;
      expect(jobRows.length).toBeGreaterThan(0);
      expect(jobRows.every((row) => row.workspace_id === WORKSPACE_A)).toBe(true);
      expect(
        await tx.unsafe('SELECT * FROM quota_admissions WHERE workspace_id = $1', [WORKSPACE_B]),
      ).toEqual([]);
    });
    await db.sql.begin(async (tx) => {
      await tx.unsafe('SET LOCAL ROLE ostia_app');
      expect(await tx.unsafe('SELECT * FROM quota_admissions')).toEqual([]);
      expect(await tx.unsafe('SELECT * FROM jobs')).toEqual([]);
      expect(await tx.unsafe('SELECT * FROM audit_outbox')).toEqual([]);
    });
  });

  test('the contract step closes the old app shape and keeps existing keys', async () => {
    const before = await auditCounts();
    expect(before.total).toBe(before.keyed);

    await db.sql.unsafe(readFileSync(CONTRACT, 'utf8'));

    let refused = false;
    try {
      await db.withWorkspace(WORKSPACE_A, (tenant) =>
        tenant.unsafe(
          `INSERT INTO audit_events (workspace_id, actor_kind, actor_id, action)
           VALUES ($1, 'operator_user', $2, 'legacy.after-contract')`,
          [WORKSPACE_A, ACTOR.id],
        ),
      );
    } catch {
      refused = true;
    }
    expect(refused).toBe(true);

    const audit = new AuditLog(database);
    expect(
      await audit.record({
        workspaceId: WORKSPACE_A,
        eventKey: 'contract:new-writer',
        actor: ACTOR,
        action: 'new.write',
      }),
    ).toEqual({ recorded: true });
    const after = await auditCounts();
    expect(after.missing).toBe(0);
    expect(after.total).toBe(before.total + 1);
  });
});
