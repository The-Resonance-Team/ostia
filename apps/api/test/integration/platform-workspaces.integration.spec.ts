import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { SqlDatabase } from '../../src/platform/database';
import {
  InvalidSlugError,
  ReservedSlugError,
  SlugTakenError,
} from '../../src/platform/workspaces/slug';
import {
  IdentityEmailConflictError,
  WorkspaceStore,
  type OnboardingIdentity,
} from '../../src/platform/workspaces/workspace-store';
import { createTestDatabase, type TestDatabase } from '../support/postgres-platform';

const url = process.env.DATABASE_URL;
const BASE_DOMAIN = 'ostia.test';

// The CI integration lane supplies a throwaway PostgreSQL service; a local run
// without one skips instead of pretending to pass.
describe.skipIf(!url)('Workspace onboarding against PostgreSQL', () => {
  let db: TestDatabase;
  let database: SqlDatabase;
  let store: WorkspaceStore;

  const identity = (name: string): OnboardingIdentity => ({
    issuer: 'https://idp.ostia.test',
    subject: name,
    email: `${name}@example.test`,
    displayName: name,
  });

  beforeAll(async () => {
    db = await createTestDatabase(url!);
    await db.applyMigrations();
    database = new SqlDatabase(db.url);
    store = new WorkspaceStore(database, BASE_DOMAIN);
  }, 120_000);

  afterAll(async () => {
    await database?.close();
    await db?.drop();
  }, 60_000);

  test('onboards once and a second call is idempotent', async () => {
    const first = await store.onboard({
      identity: identity('alpha'),
      workspaceName: 'Alpha Workspace',
    });
    expect(first.created).toBe(true);
    expect(first.slug).toBe('alpha-workspace');
    expect(first.host).toBe('alpha-workspace.ostia.test');
    expect(first.role).toBe('owner');

    const second = await store.onboard({
      identity: identity('alpha'),
      workspaceName: 'Alpha Workspace',
    });
    expect(second.created).toBe(false);
    expect(second.workspaceId).toBe(first.workspaceId);

    const [counts] = await db.withWorkspace(first.workspaceId, (tenant) =>
      tenant.unsafe(
        `SELECT
           (SELECT count(*)::int FROM workspaces WHERE slug = 'alpha-workspace') AS workspaces,
           (SELECT count(*)::int FROM users WHERE email = 'alpha@example.test') AS users,
           (SELECT count(*)::int FROM workspace_memberships WHERE workspace_id = $1) AS memberships,
           (SELECT count(*)::int FROM workspace_domains WHERE workspace_id = $1) AS domains`,
        [first.workspaceId],
      ),
    );
    expect(counts).toEqual({ workspaces: 1, users: 1, memberships: 1, domains: 1 });
  });

  test('rejects a slug collision and a reserved hostname', async () => {
    await expect(
      store.onboard({ identity: identity('beta'), workspaceName: 'Alpha Workspace' }),
    ).rejects.toThrow(SlugTakenError);
    await expect(
      store.onboard({ identity: identity('gamma'), workspaceName: 'Admin' }),
    ).rejects.toThrow(ReservedSlugError);
    await expect(
      store.onboard({ identity: identity('gamma'), workspaceName: '!!!' }),
    ).rejects.toThrow(InvalidSlugError);
    // A failed onboarding leaves no half-created Workspace or user behind.
    const [counts] = await db.sql.unsafe(
      `SELECT
         (SELECT count(*)::int FROM workspaces WHERE slug IN ('admin', 'alpha-workspace')) AS workspaces,
         (SELECT count(*)::int FROM users WHERE email IN ('gamma@example.test')) AS users`,
    );
    expect(counts).toEqual({ workspaces: 1, users: 0 });
    const beta = await store.onboard({
      identity: identity('beta'),
      workspaceName: 'Beta Workspace',
    });
    expect(beta.slug).toBe('beta-workspace');
  });

  test('rejects an email already bound to another identity', async () => {
    await expect(
      store.onboard({
        identity: {
          issuer: 'https://idp.ostia.test',
          subject: 'other-alpha',
          email: 'alpha@example.test',
        },
        workspaceName: 'Another Alpha',
      }),
    ).rejects.toThrow(IdentityEmailConflictError);
  });

  test('resolves host to Workspace before any tenant lookup', async () => {
    const alpha = await store.onboard({
      identity: identity('alpha'),
      workspaceName: 'Alpha Workspace',
    });
    expect(await store.resolveHost('alpha-workspace.ostia.test')).toEqual({
      workspaceId: alpha.workspaceId,
      slug: 'alpha-workspace',
    });
    expect(await store.resolveHost('unknown.ostia.test')).toBeUndefined();
  });

  test('membership is per Workspace', async () => {
    const alpha = await store.onboard({
      identity: identity('alpha'),
      workspaceName: 'Alpha Workspace',
    });
    const beta = await store.onboard({
      identity: identity('beta'),
      workspaceName: 'Beta Workspace',
    });
    expect(await store.membership(alpha.userId, alpha.workspaceId)).toEqual({ role: 'owner' });
    expect(await store.membership(alpha.userId, beta.workspaceId)).toBeUndefined();
  });

  test('row-level security denies another Workspace even with a valid context', async () => {
    await db.createAppRole();
    const alpha = await store.onboard({
      identity: identity('alpha'),
      workspaceName: 'Alpha Workspace',
    });
    const beta = await store.onboard({ identity: identity('beta'), workspaceName: 'Beta' });

    // FORCE row-level security means a non-superuser owner is subject to the
    // policy too: without a Workspace context even the owner sees no row.
    // The CI database connects as the postgres superuser, which always
    // bypasses RLS, so the denial is only asserted for a role that RLS can
    // apply to.
    const [role] = await db.sql.unsafe(
      'SELECT rolsuper OR rolbypassrls AS bypasses FROM pg_roles WHERE rolname = current_user',
    );
    const ownerRows = await db.sql.unsafe('SELECT * FROM workspace_memberships');
    if (role!.bypasses) expect(ownerRows.length).toBeGreaterThan(0);
    else expect(ownerRows).toEqual([]);

    await db.sql.begin(async (tx) => {
      await tx.unsafe('SET LOCAL ROLE ostia_app');
      await tx.unsafe("SELECT set_config('app.workspace_id', $1, true)", [alpha.workspaceId]);

      const visible = await tx.unsafe('SELECT workspace_id FROM workspace_memberships');
      expect(visible.length).toBeGreaterThan(0);
      expect(
        visible.every((row: { workspace_id: string }) => row.workspace_id === alpha.workspaceId),
      ).toBe(true);

      const hidden = await tx.unsafe(
        'SELECT * FROM workspace_memberships WHERE workspace_id = $1',
        [beta.workspaceId],
      );
      expect(hidden).toEqual([]);

      await tx.unsafe('SAVEPOINT cross_tenant');
      let denied = false;
      try {
        // A real user of the other Workspace: the only reason this insert can
        // fail is the row-level security WITH CHECK, not a foreign key.
        await tx.unsafe(
          "INSERT INTO workspace_memberships (workspace_id, user_id, role) VALUES ($1, $2, 'owner')",
          [beta.workspaceId, beta.userId],
        );
      } catch (error) {
        denied = true;
        // Bun's SQL driver keeps the PostgreSQL SQLSTATE in errno.
        expect((error as { errno?: string }).errno).toBe('42501');
        await tx.unsafe('ROLLBACK TO SAVEPOINT cross_tenant');
      }
      expect(denied).toBe(true);
    });

    // Without any context the policy denies everything.
    await db.sql.begin(async (tx) => {
      await tx.unsafe('SET LOCAL ROLE ostia_app');
      const rows = await tx.unsafe('SELECT * FROM workspace_memberships');
      expect(rows).toEqual([]);
    });
  });

  test('the two seeded Workspaces keep members and hosts separate', async () => {
    await db.seed('0001_two_workspaces.sql');
    const alpha = await store.resolveHost('alpha.ostia.test');
    const beta = await store.resolveHost('beta.ostia.test');
    expect(alpha?.workspaceId).toBe('11111111-1111-4111-8111-111111111111');
    expect(beta?.workspaceId).toBe('22222222-2222-4222-8222-222222222222');
    expect(alpha?.workspaceId).not.toBe(beta?.workspaceId);
    expect(
      await store.membership('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', alpha!.workspaceId),
    ).toEqual({ role: 'owner' });
    expect(
      await store.membership('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', beta!.workspaceId),
    ).toBeUndefined();
    // Re-seeding changes nothing.
    await db.seed('0001_two_workspaces.sql');
    const [counts] = await db.sql.unsafe(
      'SELECT count(*)::int AS workspaces FROM workspaces WHERE id IN ($1, $2)',
      [alpha!.workspaceId, beta!.workspaceId],
    );
    expect(counts.workspaces).toBe(2);
  });
});
