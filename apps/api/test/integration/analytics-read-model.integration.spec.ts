import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { randomBytes, randomUUID } from 'node:crypto';
import { AuditLog } from '../../src/platform/audit/audit-log';
import { SqlDatabase } from '../../src/platform/database';
import { CredentialStore } from '../../src/platform/credentials/credential-store';
import { EnvKeyring } from '../../src/platform/credentials/keyring';
import type { AuditActor } from '../../src/platform/identity/principal';
import { QuotaAdmission } from '../../src/platform/quota/quota-admission';
import type { QuotaSnapshot } from '../../src/platform/quota/quota-contract';
import { AnalyticsReadModel } from '../../src/analytics/read-model';
import { ControlReadModel } from '../../src/analytics/control-read-model';
import { analyticsCsv, exportDocument } from '../../src/analytics/export';
import { createTestDatabase, type TestDatabase } from '../support/postgres-platform';

const url = process.env.DATABASE_URL;
const WORKSPACE_A = '11111111-1111-4111-8111-111111111111';
const ACTOR: AuditActor = { kind: 'operator_user', id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' };
const NOW = Date.now();
const FIXED_WINDOW = {
  kind: 'fixed' as const,
  startsAt: new Date(NOW - 86_400_000).toISOString(),
  endsAt: new Date(NOW + 20 * 86_400_000).toISOString(),
};

// The CI integration lane supplies a throwaway PostgreSQL; a local run
// without one skips instead of pretending to pass.
describe.skipIf(!url)('Analytics read model against PostgreSQL', () => {
  let db: TestDatabase;
  let database: SqlDatabase;
  let credentials: CredentialStore;
  let analytics: AnalyticsReadModel;
  let control: ControlReadModel;
  let quota: QuotaAdmission;

  function snapshot(overrides: Partial<QuotaSnapshot> = {}): QuotaSnapshot {
    return {
      workspaceId: WORKSPACE_A,
      scope: 'resend:notifications:default',
      metric: 'emails',
      unit: 'emails',
      window: FIXED_WINDOW,
      limit: 100,
      used: 20,
      observedAt: new Date(NOW - 3_600_000).toISOString(),
      expiresAt: new Date(NOW + 3_600_000).toISOString(),
      source: 'collector:resend',
      revision: `rev-${randomUUID()}`,
      ...overrides,
    };
  }

  beforeAll(async () => {
    db = await createTestDatabase(url!);
    await db.applyMigrations();
    await db.seed('0001_two_workspaces.sql');
    database = new SqlDatabase(db.url);
    credentials = new CredentialStore(
      database,
      new EnvKeyring(new Map([['v1', randomBytes(32)]]), 'v1'),
    );
    analytics = new AnalyticsReadModel(database, credentials, [
      { name: 'resend', capabilities: ['notifications'], mode: 'live' },
      { name: 'context7', capabilities: ['ai'], mode: 'live' },
      { name: 'cloudflare', capabilities: ['storage'], mode: 'live' },
    ]);
    control = new ControlReadModel(database, credentials, analytics);
    quota = new QuotaAdmission(database, new AuditLog(database));
    await credentials.put(
      {
        workspaceId: WORKSPACE_A,
        provider: 'resend',
        account: 'default',
        capability: 'notifications',
        field: 'apiKey',
      },
      'fake-test-secret',
      ACTOR,
    );
  }, 120_000);

  afterAll(async () => {
    await database?.close();
    await db?.drop();
  }, 60_000);

  test('a Provider measurement is one quota scope with its unit and window', async () => {
    await quota.recordSnapshot(snapshot());
    const reports = await analytics.reports(WORKSPACE_A);
    const resend = reports.find(
      (row) => row.provider === 'resend' && row.capability === 'notifications',
    );
    expect(resend?.headroomPercent).toBe(80);
    expect(resend?.unknown).toBe(false);
    expect(resend?.reason).toBe('ready');
    expect(resend?.measurement?.metrics[0]?.unit).toBe('emails');
    expect(resend?.measurement?.metrics[0]?.window.kind).toBe('month');

    const cloudflare = reports.find((row) => row.provider === 'cloudflare');
    expect(cloudflare?.configured).toBe(false);
    expect(cloudflare?.reason).toBe('no-credentials');
    expect(cloudflare?.headroomPercent).toBeNull();
  });

  test('different units stay separate metrics in one measurement', async () => {
    await quota.recordSnapshot(
      snapshot({ metric: 'requests', unit: 'requests', limit: 10, used: 5 }),
    );
    const reports = await analytics.reports(WORKSPACE_A);
    const resend = reports.find(
      (row) => row.provider === 'resend' && row.capability === 'notifications',
    );
    expect(resend?.measurement?.metrics.map(({ unit }) => unit)).toEqual(['emails', 'requests']);
    // The binding metric (50% left) sets the headroom, not the roomier one.
    expect(resend?.headroomPercent).toBe(50);
  });

  test('an expired measurement is stale, never a fabricated zero', async () => {
    await credentials.put(
      {
        workspaceId: WORKSPACE_A,
        provider: 'context7',
        account: 'default',
        capability: 'ai',
        field: 'apiKey',
      },
      'fake-test-secret',
      ACTOR,
    );
    await quota.recordSnapshot(
      snapshot({
        scope: 'context7:ai:default',
        metric: 'requests',
        unit: 'requests',
        limit: 1000,
        used: 10,
        observedAt: new Date(NOW - 7_200_000).toISOString(),
        expiresAt: new Date(NOW - 3_600_000).toISOString(),
      }),
    );
    const report = await analytics.analytics(WORKSPACE_A, {
      from: new Date(NOW - 86_400_000).toISOString(),
      to: new Date(NOW + 3_600_000).toISOString(),
    });
    const context7 = report.series.find(({ scope }) => scope.provider === 'context7');
    expect(context7?.scope.unknown).toBe(true);
    expect(context7?.scope.reason).toBe('stale-allowance');
    expect(context7?.coverage.freshness).toBe('stale');
    expect(context7?.scope.headroomPercent).toBeNull();
  });

  test('the collector last success is visible', async () => {
    const finished = new Date(NOW - 1_800_000).toISOString();
    await db.withWorkspace(WORKSPACE_A, (tenant) =>
      tenant.unsafe(
        `INSERT INTO collector_runs
           (id, workspace_id, provider, capability, account, status, started_at, finished_at, error)
         VALUES ($1, $2, 'resend', 'notifications', 'default', 'succeeded', $3, $3, NULL)`,
        [randomUUID(), WORKSPACE_A, finished],
      ),
    );
    const collector = await analytics.collector(WORKSPACE_A);
    expect(collector?.lastSuccessAt).toBe(finished);
    expect(collector?.lastAttemptAt).toBe(finished);
    expect(collector?.lastError).toBeNull();
  });

  test('the routing trace reads admitted quota decisions', async () => {
    const decision = await quota.admit({
      workspaceId: WORKSPACE_A,
      scope: 'resend:notifications:default',
      metric: 'emails',
      unit: 'emails',
      window: FIXED_WINDOW,
      amount: 1,
      attemptId: `attempt-${randomUUID()}`,
      now: NOW,
    });
    expect(decision.allowed).toBe(true);
    const decisions = await control.decisions(WORKSPACE_A, { limit: 5 });
    expect(decisions.length).toBeGreaterThan(0);
    expect(decisions[0]).toMatchObject({
      provider: 'resend',
      account: 'default',
      capability: 'notifications',
      outcome: 'sent',
    });
  });

  test('the routing pin is a Workspace preference', async () => {
    expect(await analytics.pin(WORKSPACE_A)).toBeNull();
    await analytics.setPin(WORKSPACE_A, 'resend');
    expect(await analytics.pin(WORKSPACE_A)).toBe('resend');
    const report = await analytics.reports(WORKSPACE_A);
    const context7 = report.find((row) => row.provider === 'context7');
    expect(context7?.reason).toBe('outside-pin');
    await analytics.setPin(WORKSPACE_A, null);
    expect(await analytics.pin(WORKSPACE_A)).toBeNull();
  });

  test('a lower Provider read is recorded as drift, not subtracted from usage', async () => {
    await quota.recordSnapshot(
      snapshot({ used: 10, observedAt: new Date(NOW - 1_200_000).toISOString() }),
    );
    await quota.admit({
      workspaceId: WORKSPACE_A,
      scope: 'resend:notifications:default',
      metric: 'emails',
      unit: 'emails',
      window: FIXED_WINDOW,
      amount: 1,
      attemptId: `attempt-${randomUUID()}`,
      now: NOW,
    });
    const drift = await analytics.drift(
      WORKSPACE_A,
      new Date(NOW - 86_400_000).toISOString(),
      new Date(NOW + 3_600_000).toISOString(),
    );
    expect(drift.length).toBeGreaterThan(0);
    expect(drift[0]?.drift).toBeGreaterThan(0);
  });

  test('settings read Credential addresses and never a value', async () => {
    const settings = await control.settings(WORKSPACE_A);
    expect(settings.credentials.present).toBe(true);
    expect(settings.credentials.fields.map(({ field }) => field)).toContain('apiKey');
    expect(settings.credentials.accounts.map(({ account }) => account)).toContain('default');
    expect(JSON.stringify(settings)).not.toContain('fake-test-secret');
  });

  test('the export is redacted and carries quota and drift rows', async () => {
    const report = await analytics.analytics(WORKSPACE_A, {
      from: new Date(NOW - 86_400_000).toISOString(),
      to: new Date(NOW + 3_600_000).toISOString(),
    });
    const drift = await analytics.drift(
      WORKSPACE_A,
      new Date(NOW - 86_400_000).toISOString(),
      new Date(NOW + 3_600_000).toISOString(),
    );
    const csv = analyticsCsv(exportDocument(report, drift));
    expect(csv.split('\n')[0]).toContain('section,provider,account,capability');
    expect(csv).toContain('quota,resend,default,notifications');
    expect(csv).toContain('drift');
    expect(csv).not.toContain('fake-test-secret');
  });
});
