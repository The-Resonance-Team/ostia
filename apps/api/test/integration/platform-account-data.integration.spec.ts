import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import {
  AccountData,
  AccountDeletionBlockedError,
  ExportNotFoundError,
} from '../../src/platform/account/account-data';
import { AuditLog } from '../../src/platform/audit/audit-log';
import { SqlDatabase } from '../../src/platform/database';
import { PrincipalStore } from '../../src/platform/identity/principal-store';
import type { AuditActor } from '../../src/platform/identity/principal';
import type { PlatformConfig } from '../../src/platform/platform-config';
import { SessionStore } from '../../src/platform/identity/session-store';
import { WorkspaceStore } from '../../src/platform/workspaces/workspace-store';
import { createTestDatabase, type TestDatabase } from '../support/postgres-platform';

const url = process.env.DATABASE_URL;
const WORKSPACE_A = '11111111-1111-4111-8111-111111111111';
const USER_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const BASE_DOMAIN = 'ostia.test';

const config: PlatformConfig = {
  baseDomain: BASE_DOMAIN,
  publicScheme: 'http',
  trustProxy: false,
  secureCookies: true,
  sessionTtlSeconds: 3600,
  identitySessionTtlSeconds: 300,
  handoffTtlSeconds: 60,
  authFixture: true,
  accountRetentionDays: 30,
  exportTtlSeconds: 3600,
};

const actor: AuditActor = { kind: 'operator_user', id: USER_A };

describe.skipIf(!url)('Account export and deletion against PostgreSQL', () => {
  let db: TestDatabase;
  let database: SqlDatabase;
  let workspaces: WorkspaceStore;
  let accounts: AccountData;
  let principals: PrincipalStore;
  let sessions: SessionStore;

  beforeAll(async () => {
    db = await createTestDatabase(url!);
    await db.applyMigrations();
    await db.seed('0001_two_workspaces.sql');
    database = new SqlDatabase(db.url);
    workspaces = new WorkspaceStore(database, BASE_DOMAIN);
    accounts = new AccountData(database, workspaces, new AuditLog(database), config);
    principals = new PrincipalStore(database);
    sessions = new SessionStore(database);
    await db.withWorkspace(WORKSPACE_A, (tenant) =>
      tenant.unsafe(
        `INSERT INTO account_metadata (workspace_id, provider, account, note, email)
         VALUES ($1, 'cloudflare', 'default', 'beta account', 'owner@example.test')`,
        [WORKSPACE_A],
      ),
    );
    await principals.createGatewayKey({
      workspaceId: WORKSPACE_A,
      label: 'beta key',
      scopes: ['read'],
    });
    await new AuditLog(database).record({
      workspaceId: WORKSPACE_A,
      eventKey: `seed:${WORKSPACE_A}:audit-export`,
      actor,
      action: 'workspace.seeded',
      subject: 'alpha',
    });
  }, 120_000);

  afterAll(async () => {
    await database?.close();
    await db?.drop();
  }, 60_000);

  test('an export is generated once, readable until its TTL, and never holds a secret', async () => {
    const record = await accounts.requestExport({
      userId: USER_A,
      workspaceId: WORKSPACE_A,
      actor,
    });
    expect(record.workspaceId).toBe(WORKSPACE_A);
    expect(record.checksum).toMatch(/^[a-f0-9]{64}$/);
    expect(record.bytes).toBeGreaterThan(0);

    const listed = await accounts.listExports({ userId: USER_A, workspaceId: WORKSPACE_A });
    expect(listed.map((entry) => entry.id)).toEqual([record.id]);

    const { document } = await accounts.readExport({
      userId: USER_A,
      workspaceId: WORKSPACE_A,
      exportId: record.id,
      actor,
    });
    expect(document.format).toBe('ostia.account-export');
    expect(document.workspace.slug).toBe('alpha');
    expect(document.user.id).toBe(USER_A);
    expect(document.accounts[0]?.note).toBe('beta account');
    expect(document.access.gatewayKeys).toHaveLength(1);
    expect(JSON.stringify(document)).not.toContain('ostia_gk_');
    expect(document.audit.events.length).toBeGreaterThan(0);
    // The checksum is verifiable from the download: the stored text is exact.
    expect(createHash('sha256').update(JSON.stringify(document)).digest('hex')).toBe(
      record.checksum,
    );

    // The TTL is enforced: an expired document is refused even by its owner.
    await db.withWorkspace(WORKSPACE_A, (tenant) =>
      tenant.unsafe(
        "UPDATE workspace_exports SET created_at = now() - interval '2 hours', expires_at = now() - interval '1 hour' WHERE id = $1",
        [record.id],
      ),
    );
    await expect(
      accounts.readExport({ userId: USER_A, workspaceId: WORKSPACE_A, exportId: record.id, actor }),
    ).rejects.toBeInstanceOf(ExportNotFoundError);
    expect(await accounts.listExports({ userId: USER_A, workspaceId: WORKSPACE_A })).toEqual([]);
  });

  test('a non-member cannot export another Workspace', async () => {
    await expect(
      accounts.requestExport({ userId: USER_B, workspaceId: WORKSPACE_A, actor }),
    ).rejects.toBeDefined();
  });

  test('deletion marks the Workspace, stops routing, and the purge removes it after retention', async () => {
    const session = await sessions.createSession({
      workspaceId: WORKSPACE_A,
      userId: USER_A,
      host: 'alpha.ostia.test',
      ttlSeconds: 3600,
    });
    const summary = await accounts.deleteAccount({ userId: USER_A, actor });
    expect(summary.workspacesMarked).toEqual(['alpha']);
    expect(summary.purgeAfter).toBeTruthy();

    // Routing and the workspace list stop immediately; the session is gone.
    expect(await workspaces.resolveHost('alpha.ostia.test')).toBeUndefined();
    expect(await workspaces.listForUser(USER_A)).toEqual([]);
    expect(
      await sessions.findSession({
        token: session.token,
        workspaceId: WORKSPACE_A,
        host: 'alpha.ostia.test',
      }),
    ).toBeUndefined();
    const user = await db.sql.unsafe<{ deleted_at: unknown }[]>(
      'SELECT deleted_at FROM users WHERE id = $1',
      [USER_A],
    );
    expect(user[0]!.deleted_at).not.toBeNull();

    // Nothing is hard-deleted inside the retention window.
    const early = await accounts.purgeExpired(new Date());
    expect(early.workspaces).toBe(0);
    expect(early.users).toBe(0);

    const later = await accounts.purgeExpired(new Date(Date.now() + 31 * 24 * 60 * 60 * 1000));
    expect(later.workspaces).toBe(1);
    expect(later.users).toBe(1);
    const gone = await db.sql.unsafe('SELECT 1 FROM workspaces WHERE id = $1', [WORKSPACE_A]);
    expect(gone).toHaveLength(0);
    const evidence = await db.sql.unsafe<{ purged_at: unknown }[]>(
      'SELECT purged_at FROM account_deletions WHERE user_hash IS NOT NULL',
    );
    expect(evidence[0]!.purged_at).not.toBeNull();
  });

  test('a shared Workspace owned with others blocks deletion', async () => {
    const onboarded = await workspaces.onboard({
      identity: {
        issuer: 'https://idp.ostia.test',
        subject: 'shared-owner',
        email: 'shared@example.test',
      },
      workspaceName: 'Shared',
    });
    await db.withWorkspace(onboarded.workspaceId, (tenant) =>
      tenant.unsafe(
        `INSERT INTO workspace_memberships (workspace_id, user_id, role)
         VALUES ($1, $2, 'member')`,
        [onboarded.workspaceId, USER_B],
      ),
    );
    await expect(
      accounts.deleteAccount({
        userId: onboarded.userId,
        actor: { kind: 'operator_user', id: onboarded.userId },
      }),
    ).rejects.toBeInstanceOf(AccountDeletionBlockedError);
  });
});
