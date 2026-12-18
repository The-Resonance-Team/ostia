#!/usr/bin/env bun
/**
 * Wave 7.3 - import, restore and cutover rehearsal.
 *
 * Runs the whole rehearsal against a throwaway PostgreSQL database on the
 * local substrate:
 *
 *   1. materialize the Wave 0 hosted-D1 fixture and export a real snapshot;
 *   2. run the deploy migration job, then import the snapshot twice;
 *   3. reconcile canonical counts and checksums, and account for quarantine;
 *   4. verify the Credential key transfer and the revocation of imported keys;
 *   5. drill a tampered-partition quarantine and a wrong-source-key reconnect;
 *   6. dump, destroy and restore the database, timing every phase;
 *   7. hand the collector lock from the old collector to the new one and prove
 *      a single writer under contention.
 *
 * It writes machine-readable evidence to .scratch/wave7-rehearsal/evidence.json
 * and never touches a committed fixture or a staging environment. The fixture
 * keys below are the documented fake test values, never real secrets.
 */
import { SQL } from 'bun';
import { Database } from 'bun:sqlite';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EnvKeyring, open, type Envelope } from '@ostia/credentials';
import {
  decryptSnapshot,
  encryptSnapshot,
  runExport,
  sha256Hex,
  snapshotAad,
  type Manifest,
} from '@ostia/worker/export';
import { runImport, type ImportOutcome } from '../src/import';
import {
  DEFAULT_ADMIN_URL,
  databaseUrl,
  diffFingerprints,
  dropDatabase,
  fingerprint,
  migrate,
  recreateDatabase,
  workspaceIdOf,
  withWorkspace,
  type FingerprintDiff,
} from './rehearsal/database';
import { buildD1, buildLocalDir, encryptHostedField } from './rehearsal/fixture';
import {
  acquireCollectorLock,
  collectorLockHeld,
  contendOnce,
  releaseCollectorLock,
} from './rehearsal/single-writer';

const repoRoot = join(import.meta.dir, '../../..');
const scratch = join(repoRoot, '.scratch/wave7-rehearsal');

const adminUrl = process.env.REHEARSAL_ADMIN_URL ?? DEFAULT_ADMIN_URL;
const databaseName = process.env.REHEARSAL_DATABASE ?? 'ostia_rehearsal';
const quarantineDatabase = databaseName + '_quarantine';
const reconnectDatabase = databaseName + '_reconnect';
const reconnectOkDatabase = databaseName + '_reconnect_ok';
const keepDatabases = process.argv.includes('--keep-databases');

const workspaceSlug = 'rehearsal-workspace';
/** The fixture was generated on 2026-12-16; a pinned clock keeps expiry deterministic. */
const rehearsalNow = () => new Date('2026-12-16T12:00:00.000Z');

/** Documented fake fixture values, never real secrets. */
const passphrase = process.env.OSTIA_EXPORT_KEY ?? 'fixture-export-key-not-a-secret';
const keyring = new EnvKeyring(new Map([['v1', Buffer.alloc(32, 3)]]), 'v1');
const hubStateKey =
  process.env.OSTIA_IMPORT_HUB_STATE_KEY ?? Buffer.alloc(32, 7).toString('base64url');
const hubMasterKey = process.env.OSTIA_IMPORT_HUB_MASTER_KEY ?? 'fixture-master-key-not-a-secret';

type Check = { name: string; ok: boolean; expected: unknown; actual: unknown };
type Timings = Record<string, number>;
type Evidence = {
  startedAt: string;
  finishedAt?: string;
  environment: Record<string, unknown>;
  timings: Timings;
  snapshot?: Record<string, unknown>;
  imports?: Record<string, unknown>;
  reconciliation?: Record<string, unknown>;
  keyTransfer?: Record<string, unknown>;
  revocation?: Record<string, unknown>;
  quarantineDrill?: Record<string, unknown>;
  reconnectDrill?: Record<string, unknown>;
  restore?: Record<string, unknown>;
  cutover?: Record<string, unknown>;
  checks: Check[];
  failures: string[];
};

const evidence: Evidence = {
  startedAt: new Date().toISOString(),
  environment: {
    postgres: 'PostgreSQL 17 at ' + new URL(adminUrl).host,
    database: databaseName,
    bun: Bun.version,
    workspace: workspaceSlug,
    pinnedClock: rehearsalNow().toISOString(),
  },
  timings: {},
  checks: [],
  failures: [],
};

function round(ms: number): number {
  return Math.round(ms * 10) / 10;
}

async function timed<T>(name: string, run: () => Promise<T> | T): Promise<T> {
  const started = performance.now();
  try {
    return await run();
  } finally {
    evidence.timings[name] = round(performance.now() - started);
  }
}

function check(name: string, ok: boolean, expected: unknown, actual: unknown): void {
  evidence.checks.push({ name, ok, expected, actual });
  if (!ok) evidence.failures.push(name);
}

function run(command: string, args: string[], env: Record<string, string> = {}): string {
  const proc = Bun.spawnSync({
    cmd: [command, ...args],
    env: { ...process.env, ...env },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  if (proc.exitCode !== 0) {
    throw new Error(command + ' failed: ' + proc.stderr.toString() + proc.stdout.toString());
  }
  return proc.stdout.toString().trim();
}

function summaryOf(outcome: ImportOutcome, durationMs: number): Record<string, unknown> {
  return {
    status: outcome.status,
    runId: outcome.runId,
    workspaceId: outcome.workspaceId,
    snapshotChecksum: outcome.snapshotChecksum,
    counts: outcome.counts,
    units: outcome.units,
    quarantine: outcome.quarantine,
    durationMs: round(durationMs),
  };
}

async function measure<T>(run: () => Promise<T>): Promise<{ value: T; durationMs: number }> {
  const started = performance.now();
  const value = await run();
  return { value, durationMs: round(performance.now() - started) };
}

function importOptions(
  exportDir: string,
  url: string,
  workDir: string,
  overrides: Record<string, string> = {},
): Parameters<typeof runImport>[0] {
  return {
    exportDir,
    databaseUrl: url,
    workspaceSlug,
    workspaceName: 'Rehearsal Workspace',
    baseDomain: 'ostia.test',
    workDir,
    passphrase,
    keyring,
    env: {
      OSTIA_IMPORT_HUB_STATE_KEY: hubStateKey,
      OSTIA_IMPORT_HUB_MASTER_KEY: hubMasterKey,
      ...overrides,
    },
    now: rehearsalNow,
  };
}

/**
 * Re-encrypts one bundle partition with one flipped byte.
 *
 * The manifest's bundle checksum is updated so the snapshot still opens; only
 * the partition's own content checksum can notice the change. That is exactly
 * the QA 7.1 case the importer quarantines.
 */
async function tamperUnit(exportDir: string, unitId: string, workDir: string): Promise<void> {
  const manifestPath = join(exportDir, 'manifest.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Manifest;
  mkdirSync(workDir, { recursive: true });
  const bundlePath = join(workDir, 'bundle.jsonl');
  await decryptSnapshot({
    inputPath: join(exportDir, manifest.snapshot.path),
    outputPath: bundlePath,
    passphrase,
    binding: {
      formatVersion: manifest.formatVersion,
      owner: manifest.owner.workspace,
      ttlExpiresAt: manifest.ttl.expiresAt,
      contentChecksum: manifest.totals.checksum,
    },
  });
  const bundle = readFileSync(bundlePath);
  const newline = bundle.indexOf(0x0a);
  const header = JSON.parse(bundle.subarray(0, newline).toString('utf8')) as {
    units: { id: string; bytes: number }[];
  };
  const victim = header.units.find((unit) => unit.id === unitId);
  if (!victim) throw new Error('No unit ' + unitId + ' in the bundle');
  let offset = newline + 1;
  for (const unit of header.units) {
    if (unit.id === unitId) break;
    offset += unit.bytes;
  }
  bundle[offset + Math.min(5, victim.bytes - 1)] ^= 0xff;
  writeFileSync(bundlePath, bundle);
  const cipher = await encryptSnapshot({
    inputPath: bundlePath,
    outputPath: join(workDir, 'tampered.enc'),
    passphrase,
    aad: snapshotAad({
      formatVersion: manifest.formatVersion,
      owner: manifest.owner.workspace,
      ttlExpiresAt: manifest.ttl.expiresAt,
      contentChecksum: manifest.totals.checksum,
    }),
  });
  cpSync(join(workDir, 'tampered.enc'), join(exportDir, manifest.snapshot.path));
  manifest.snapshot.bundle.bytes = bundle.length;
  manifest.snapshot.bundle.checksum = sha256Hex(bundle);
  manifest.snapshot.cipher = { ...manifest.snapshot.cipher, ...cipher };
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
}

type Accounting = {
  dispositions: { disposition: string; count: number }[];
  ledgerReasons: { disposition: string; reason: string | null; count: number }[];
  reviewReasons: { reason: string; count: number }[];
  reviewDetails: { source_unit: string; source_key: string; reason: string; candidate: unknown }[];
  quarantineReasons: { reason: string; count: number }[];
  auditActions: { action: string; count: number }[];
  preferences: { name: string; value: unknown }[];
  runs: { status: string; count: number }[];
};

async function accounting(url: string): Promise<Accounting> {
  const sql = new SQL(url, { max: 1 });
  try {
    const workspaceId = await workspaceIdOf(sql, workspaceSlug);
    return await withWorkspace(sql, workspaceId, async (tx) => ({
      dispositions: (await tx.unsafe(
        'SELECT disposition, count(*)::int AS count FROM import_ledger GROUP BY 1 ORDER BY 1',
      )) as { disposition: string; count: number }[],
      ledgerReasons: (await tx.unsafe(
        'SELECT disposition, reason, count(*)::int AS count FROM import_ledger GROUP BY 1, 2 ORDER BY 1, 2',
      )) as { disposition: string; reason: string | null; count: number }[],
      reviewReasons: (await tx.unsafe(
        'SELECT reason, count(*)::int AS count FROM import_review_queue GROUP BY 1 ORDER BY 2 DESC, 1',
      )) as { reason: string; count: number }[],
      reviewDetails: (await tx.unsafe(
        'SELECT source_unit, source_key, reason, candidate FROM import_review_queue ORDER BY reason, source_unit, source_key',
      )) as { source_unit: string; source_key: string; reason: string; candidate: unknown }[],
      quarantineReasons: (await tx.unsafe(
        'SELECT reason, count(*)::int AS count FROM import_quarantine GROUP BY 1 ORDER BY 1',
      )) as { reason: string; count: number }[],
      auditActions: (await tx.unsafe(
        'SELECT action, count(*)::int AS count FROM audit_events GROUP BY 1 ORDER BY 1',
      )) as { action: string; count: number }[],
      preferences: (await tx.unsafe(
        'SELECT name, value FROM control_preferences ORDER BY name',
      )) as { name: string; value: unknown }[],
      runs: (await tx.unsafe(
        'SELECT status, count(*)::int AS count FROM import_runs GROUP BY 1 ORDER BY 1',
      )) as { status: string; count: number }[],
    }));
  } finally {
    await sql.close();
  }
}

type KeyTransfer = {
  credentials: number;
  keyVersions: string[];
  opened: number;
  auditEvents: number;
  sourceVersions: string[];
  targetVersions: string[];
};

async function verifyKeyTransfer(url: string): Promise<KeyTransfer> {
  const sql = new SQL(url, { max: 1 });
  try {
    const workspaceId = (await workspaceIdOf(sql, workspaceSlug)) as string;
    return await withWorkspace(sql, workspaceId, async (tx) => {
      const rows = (await tx.unsafe(
        'SELECT provider, account, capability, field, version, key_version, wrapped_dek, nonce, auth_tag, ciphertext' +
          ' FROM credentials ORDER BY provider, account, capability, field',
      )) as {
        provider: string;
        account: string;
        capability: string;
        field: string;
        version: number;
        key_version: string;
        wrapped_dek: Uint8Array;
        nonce: Uint8Array;
        auth_tag: Uint8Array;
        ciphertext: Uint8Array;
      }[];
      let opened = 0;
      for (const row of rows) {
        const envelope: Envelope = {
          keyVersion: row.key_version,
          wrappedDek: Buffer.from(row.wrapped_dek),
          nonce: Buffer.from(row.nonce),
          authTag: Buffer.from(row.auth_tag),
          ciphertext: Buffer.from(row.ciphertext),
        };
        await open(
          envelope,
          {
            workspaceId,
            provider: row.provider,
            account: row.account,
            capability: row.capability,
            field: row.field,
            version: row.version,
          },
          keyring,
        );
        opened += 1;
      }
      const audit = (await tx.unsafe(
        "SELECT metadata FROM audit_events WHERE action = 'credential.import'",
      )) as { metadata: { fromKeyVersion?: string; toKeyVersion?: string } }[];
      return {
        credentials: rows.length,
        keyVersions: [...new Set(rows.map((row) => row.key_version))].sort(),
        opened,
        auditEvents: audit.length,
        sourceVersions: [
          ...new Set(
            audit
              .map((row) => row.metadata.fromKeyVersion)
              .filter((version): version is string => version !== undefined),
          ),
        ].sort(),
        targetVersions: [
          ...new Set(
            audit
              .map((row) => row.metadata.toKeyVersion)
              .filter((version): version is string => version !== undefined),
          ),
        ].sort(),
      };
    });
  } finally {
    await sql.close();
  }
}

type Revocation = {
  gatewayKeys: number;
  activeGatewayKeys: number;
  r2Keys: number;
  r2KeysWithPendingToken: number;
  mcpGrants: number;
  flowKeys: number;
};

async function verifyRevocation(url: string): Promise<Revocation> {
  const sql = new SQL(url, { max: 1 });
  try {
    const workspaceId = (await workspaceIdOf(sql, workspaceSlug)) as string;
    return await withWorkspace(sql, workspaceId, async (tx) => {
      const one = async (text: string): Promise<number> => {
        const rows = (await tx.unsafe(text)) as { count: number }[];
        return rows[0]?.count ?? 0;
      };
      return {
        gatewayKeys: await one('SELECT count(*)::int AS count FROM gateway_keys'),
        activeGatewayKeys: await one(
          'SELECT count(*)::int AS count FROM gateway_keys WHERE revoked_at IS NULL',
        ),
        r2Keys: await one('SELECT count(*)::int AS count FROM cloudflare_r2_keys'),
        r2KeysWithPendingToken: await one(
          "SELECT count(*)::int AS count FROM cloudflare_r2_keys WHERE pending_token->>'tokenId' IS NOT NULL",
        ),
        mcpGrants: await one('SELECT count(*)::int AS count FROM mcp_oauth_grants'),
        flowKeys: await one('SELECT count(*)::int AS count FROM flow_keys'),
      };
    });
  } finally {
    await sql.close();
  }
}

async function rehearse(): Promise<void> {
  rmSync(scratch, { recursive: true, force: true });
  const sourceDir = join(scratch, 'source');
  mkdirSync(sourceDir, { recursive: true });
  const d1Path = join(sourceDir, 'hosted-d1.sqlite');
  const localDir = join(sourceDir, 'local');
  const exportDir = join(scratch, 'export');
  const url = databaseUrl(adminUrl, databaseName);

  await timed('fixtureBuildMs', () => {
    buildD1(d1Path, repoRoot);
    buildLocalDir(localDir, repoRoot);
  });

  const exported = await timed('exportMs', () =>
    runExport({
      d1Path,
      localDir,
      outDir: exportDir,
      owner: workspaceSlug,
      ttlSeconds: 3600,
      passphrase,
    }),
  );
  const manifest = exported.manifest;
  evidence.snapshot = {
    tool: manifest.tool,
    owner: manifest.owner.workspace,
    ttlSeconds: manifest.ttl.seconds,
    source: manifest.source,
    totals: manifest.totals,
    namespaces: manifest.namespaces,
    units: manifest.units.length,
    tables: manifest.units.filter((unit) => unit.kind === 'table').length,
    files: manifest.units.filter((unit) => unit.kind === 'file').length,
    bundleChecksum: manifest.snapshot.bundle.checksum,
    snapshotChecksum: manifest.snapshot.cipher.checksum,
  };

  await timed('databaseCreateMs', async () => {
    await recreateDatabase(adminUrl, databaseName);
    migrate(repoRoot, url);
  });

  const first = await measure(() =>
    runImport(importOptions(exportDir, url, join(scratch, 'work-1'))),
  );
  const firstFingerprint = await timed('fingerprintAfterFirstMs', () =>
    fingerprint(url, workspaceSlug),
  );
  const second = await measure(() =>
    runImport(importOptions(exportDir, url, join(scratch, 'work-2'))),
  );
  const secondFingerprint = await timed('fingerprintAfterSecondMs', () =>
    fingerprint(url, workspaceSlug),
  );
  const driftBetweenImports: FingerprintDiff[] = diffFingerprints(
    firstFingerprint,
    secondFingerprint,
  );
  evidence.imports = {
    first: summaryOf(first.value, first.durationMs),
    second: summaryOf(second.value, second.durationMs),
  };
  evidence.timings.importFirstMs = first.durationMs;
  evidence.timings.importSecondMs = second.durationMs;

  const afterImport = await accounting(url);
  evidence.reconciliation = {
    fingerprintTables: Object.keys(firstFingerprint).length,
    driftBetweenImports,
    dispositions: afterImport.dispositions,
    ledgerReasons: afterImport.ledgerReasons,
    auditActions: afterImport.auditActions,
    preferences: afterImport.preferences,
    runs: afterImport.runs,
    reviewReasons: afterImport.reviewReasons,
    reviewDetails: afterImport.reviewDetails,
    quarantineReasons: afterImport.quarantineReasons,
    tables: firstFingerprint,
  };

  check(
    'first import completed',
    first.value.status === 'completed',
    'completed',
    first.value.status,
  );
  check(
    'second import is already-completed',
    second.value.status === 'already-completed',
    'already-completed',
    second.value.status,
  );
  check(
    'second import wrote no counts',
    Object.values(second.value.counts).every((n) => n === 0),
    'all zero',
    second.value.counts,
  );
  check(
    'import twice leaves the same state',
    driftBetweenImports.length === 0,
    [],
    driftBetweenImports,
  );
  const ledgerTotal = afterImport.dispositions.reduce((sum, row) => sum + row.count, 0);
  const countedTotal = Object.values(first.value.counts).reduce((sum, count) => sum + count, 0);
  check(
    'every source record has one ledger row',
    ledgerTotal === countedTotal,
    countedTotal,
    ledgerTotal,
  );
  const reviewRows = afterImport.reviewReasons.reduce((sum, row) => sum + row.count, 0);
  check(
    'review queue accounts for review + reconnect',
    reviewRows === first.value.counts.review + first.value.counts.reconnect,
    first.value.counts.review + first.value.counts.reconnect,
    reviewRows,
  );
  const quarantineRows = afterImport.quarantineReasons.reduce((sum, row) => sum + row.count, 0);
  check(
    'quarantine accounts for quarantined records',
    quarantineRows === first.value.counts.quarantined,
    first.value.counts.quarantined,
    quarantineRows,
  );

  const keyTransfer = await verifyKeyTransfer(url);
  evidence.keyTransfer = keyTransfer;
  check(
    'every imported Credential opens under the target keyring',
    keyTransfer.opened === keyTransfer.credentials && keyTransfer.credentials > 0,
    keyTransfer.credentials,
    keyTransfer.opened,
  );
  check(
    'imported Credentials use only the target key version',
    keyTransfer.keyVersions.length === 1 && keyTransfer.keyVersions[0] === 'v1',
    ['v1'],
    keyTransfer.keyVersions,
  );
  check(
    'one credential.import audit event per sealed Credential',
    keyTransfer.auditEvents === keyTransfer.credentials,
    keyTransfer.credentials,
    keyTransfer.auditEvents,
  );
  const knownSourceVersions = ['hub-control-v2', 'hub-secret-document-v2'];
  check(
    'source key version is recorded for every sealed Credential',
    keyTransfer.sourceVersions.length > 0 &&
      keyTransfer.sourceVersions.every((version) => knownSourceVersions.includes(version)),
    knownSourceVersions,
    keyTransfer.sourceVersions,
  );

  const revocation = await verifyRevocation(url);
  evidence.revocation = revocation;
  check(
    'imported gateway keys are all retired',
    revocation.gatewayKeys > 0 && revocation.activeGatewayKeys === 0,
    'active 0',
    { active: revocation.activeGatewayKeys, total: revocation.gatewayKeys },
  );
  check('no MCP grant is created', revocation.mcpGrants === 0, 0, revocation.mcpGrants);
  check('no Flow key is created', revocation.flowKeys === 0, 0, revocation.flowKeys);
  check(
    'native R2 token id is kept for every imported R2 key',
    revocation.r2KeysWithPendingToken === revocation.r2Keys,
    revocation.r2Keys,
    revocation.r2KeysWithPendingToken,
  );
  check(
    'the native R2 key is not lost: its legacy default Account is reviewed',
    afterImport.reviewDetails.some(
      (row) => row.source_unit === 'd1:access_keys' && row.reason === 'legacy-default-account',
    ),
    'a d1:access_keys review row',
    afterImport.reviewDetails.filter((row) => row.source_unit === 'd1:access_keys'),
  );

  // Quarantine drill: a valid snapshot with one corrupted partition.
  await timed('quarantineDrillMs', async () => {
    const drillUrl = databaseUrl(adminUrl, quarantineDatabase);
    await recreateDatabase(adminUrl, quarantineDatabase);
    migrate(repoRoot, drillUrl);
    const tampered = join(scratch, 'quarantine-export');
    cpSync(exportDir, tampered, { recursive: true });
    await tamperUnit(tampered, 'd1:credentials', join(scratch, 'quarantine-tamper'));
    const outcome = await runImport(
      importOptions(tampered, drillUrl, join(scratch, 'quarantine-work')),
    );
    const sql = new SQL(drillUrl, { max: 1 });
    let rows: Record<string, unknown>[] = [];
    try {
      const workspaceId = (await workspaceIdOf(sql, workspaceSlug)) as string;
      rows = (await withWorkspace(sql, workspaceId, async (tx) =>
        tx.unsafe(
          'SELECT source_unit, reason, expected_checksum, actual_checksum FROM import_quarantine ORDER BY source_unit, reason',
        ),
      )) as Record<string, unknown>[];
    } finally {
      await sql.close();
    }
    evidence.quarantineDrill = {
      status: outcome.status,
      units: outcome.units,
      quarantine: outcome.quarantine.map((failure) => ({
        unit: failure.unit,
        reason: failure.reason,
      })),
      rows,
    };
    check(
      'tampered partition is quarantined, not imported',
      outcome.units.quarantined === 1 &&
        rows.length === 1 &&
        rows[0]?.reason === 'partition-checksum-mismatch',
      1,
      { units: outcome.units.quarantined, rows: rows.length, reason: rows[0]?.reason },
    );
  });

  // Reconnect drill: a real hosted ciphertext under the wrong source key must
  // become a reconnect, never a sealed Credential.
  await timed('reconnectDrillMs', async () => {
    const drillUrl = databaseUrl(adminUrl, reconnectDatabase);
    await recreateDatabase(adminUrl, reconnectDatabase);
    migrate(repoRoot, drillUrl);
    const drillD1 = join(scratch, 'reconnect-source', 'hosted-d1.sqlite');
    mkdirSync(join(scratch, 'reconnect-source'), { recursive: true });
    buildD1(drillD1, repoRoot);
    const patched = new Database(drillD1);
    try {
      patched.run(
        "UPDATE credentials SET ciphertext = ? WHERE provider = 'cloudflare' AND account_id = '00000000-0000-4000-8000-00000000000a'",
        [
          encryptHostedField(
            'fixture-cloudflare-token',
            {
              provider: 'cloudflare',
              capability: 'notifications',
              field: 'cloudflareApiToken',
              accountId: '00000000-0000-4000-8000-00000000000a',
            },
            hubStateKey,
          ),
        ],
      );
    } finally {
      patched.close();
    }
    const drillExport = join(scratch, 'reconnect-export');
    await runExport({
      d1Path: drillD1,
      localDir,
      outDir: drillExport,
      owner: workspaceSlug,
      ttlSeconds: 3600,
      passphrase,
    });
    const inspect = async (targetUrl: string) => {
      const sql = new SQL(targetUrl, { max: 1 });
      try {
        const workspaceId = (await workspaceIdOf(sql, workspaceSlug)) as string;
        return await withWorkspace(sql, workspaceId, async (tx) => {
          const credentialRows = (await tx.unsafe(
            'SELECT count(*)::int AS count FROM credentials',
          )) as { count: number }[];
          const reasonRows = (await tx.unsafe(
            'SELECT DISTINCT reason FROM import_review_queue ORDER BY reason',
          )) as { reason: string }[];
          const ledgerRows = (await tx.unsafe(
            "SELECT disposition FROM import_ledger WHERE source_key = 'cloudflare/00000000-0000-4000-8000-00000000000a/notifications/cloudflareApiToken'",
          )) as { disposition: string }[];
          return {
            credentials: credentialRows[0]?.count ?? 0,
            reasons: reasonRows.map((row) => row.reason),
            hostedDisposition: ledgerRows[0]?.disposition,
          };
        });
      } finally {
        await sql.close();
      }
    };
    const wrongOutcome = await runImport(
      importOptions(drillExport, drillUrl, join(scratch, 'reconnect-work'), {
        OSTIA_IMPORT_HUB_STATE_KEY: Buffer.alloc(32, 9).toString('base64url'),
      }),
    );
    const wrong = await inspect(drillUrl);
    const okUrl = databaseUrl(adminUrl, reconnectOkDatabase);
    await recreateDatabase(adminUrl, reconnectOkDatabase);
    migrate(repoRoot, okUrl);
    const okOutcome = await runImport(
      importOptions(drillExport, okUrl, join(scratch, 'reconnect-ok-work')),
    );
    const ok = await inspect(okUrl);
    evidence.reconnectDrill = {
      wrongKey: { counts: wrongOutcome.counts, ...wrong },
      correctKey: { counts: okOutcome.counts, ...ok },
    };
    check(
      'a wrong source key becomes reconnect, not a sealed Credential',
      wrong.hostedDisposition === 'reconnect' && wrong.reasons.includes('credential-unverifiable'),
      'reconnect with credential-unverifiable',
      { hostedDisposition: wrong.hostedDisposition, reasons: wrong.reasons },
    );
    check(
      'the same ciphertext seals under the correct source key',
      ok.hostedDisposition === 'mapped' && ok.credentials === wrong.credentials + 1,
      wrong.credentials + 1,
      { hostedDisposition: ok.hostedDisposition, credentials: ok.credentials },
    );
  });

  // Restore drill: dump, destroy, restore and verify the same fingerprints.
  //
  // The rehearsal database has forced row-level security, so pg_dump and
  // pg_restore run with the tenant GUC the policies read. The database holds
  // one Workspace, and the dump is a whole-database logical backup.
  const workspaceSql = new SQL(url, { max: 1 });
  let workspaceId: string;
  try {
    workspaceId = (await workspaceIdOf(workspaceSql, workspaceSlug)) as string;
  } finally {
    await workspaceSql.close();
  }
  const tenantOption = { PGOPTIONS: '-c app.workspace_id=' + workspaceId };
  const dumpPath = join(scratch, 'rehearsal.dump');
  const dump = await measure(() =>
    Promise.resolve(
      run('pg_dump', ['-Fc', '--enable-row-security', '-f', dumpPath, url], tenantOption),
    ),
  );
  const prepare = await measure(async () => {
    await recreateDatabase(adminUrl, databaseName);
  });
  const restore = await measure(() =>
    Promise.resolve(
      run('pg_restore', ['-j', '4', '--enable-row-security', '-d', url, dumpPath], tenantOption),
    ),
  );
  const restoredFingerprint = await measure(() => fingerprint(url, workspaceSlug));
  const restoreDrift = diffFingerprints(firstFingerprint, restoredFingerprint.value);
  const dumpBytes = Bun.file(dumpPath).size;
  evidence.timings.dumpMs = dump.durationMs;
  evidence.timings.restorePrepareMs = prepare.durationMs;
  evidence.timings.restoreMs = restore.durationMs;
  evidence.timings.restoreVerifyMs = restoredFingerprint.durationMs;
  evidence.restore = {
    dumpBytes,
    dumpMs: dump.durationMs,
    recreateMs: prepare.durationMs,
    restoreMs: restore.durationMs,
    verifyMs: restoredFingerprint.durationMs,
    restoreAndVerifyMs: round(restore.durationMs + restoredFingerprint.durationMs),
    rtoMs: round(prepare.durationMs + restore.durationMs + restoredFingerprint.durationMs),
    drift: restoreDrift,
  };
  check('restore reproduces every table', restoreDrift.length === 0, [], restoreDrift);

  // Cutover: stop the old collector, start the new one, prove one writer.
  await timed('cutoverMs', async () => {
    const events: Record<string, unknown>[] = [];
    const oldCollector = await acquireCollectorLock(url, 'hub-control-collector');
    if (oldCollector === null) throw new Error('The old collector could not take the lock');
    events.push({ event: 'old-collector-started', at: new Date().toISOString() });
    const blockedStart = await acquireCollectorLock(url, 'ostia-scheduler');
    if (blockedStart !== null) {
      await releaseCollectorLock(blockedStart);
      throw new Error('The new collector started while the old one held the lock');
    }
    events.push({
      event: 'new-collector-refused-while-old-runs',
      lockHeld: await collectorLockHeld(url),
      at: new Date().toISOString(),
    });
    await releaseCollectorLock(oldCollector);
    const sql = new SQL(url, { max: 1 });
    try {
      const workspaceId = (await workspaceIdOf(sql, workspaceSlug)) as string;
      await withWorkspace(sql, workspaceId, async (tx) => {
        const stoppedAt = new Date().toISOString();
        await tx.unsafe(
          "UPDATE control_preferences SET value = value || jsonb_build_object('active', false, 'stoppedAt', $1::text), updated_at = now() WHERE name = 'collector.legacy'",
          [stoppedAt],
        );
        await tx.unsafe(
          "INSERT INTO control_preferences (workspace_id, name, value) VALUES ($1, 'collector.current', jsonb_build_object('active', true, 'holder', 'ostia-scheduler', 'acquiredAt', $2::text, 'lock', 'ostia:collector:writer')) ON CONFLICT (workspace_id, name) DO UPDATE SET value = EXCLUDED.value, updated_at = now()",
          [workspaceId, stoppedAt],
        );
      });
    } finally {
      await sql.close();
    }
    events.push({ event: 'old-collector-stopped', at: new Date().toISOString() });
    const newCollector = await acquireCollectorLock(url, 'ostia-scheduler');
    if (newCollector === null) throw new Error('The new collector could not take the freed lock');
    events.push({ event: 'new-collector-started', at: new Date().toISOString() });
    const blockedWhileNewRuns = await contendOnce(url, 8, 100);
    events.push({
      event: 'contention-while-new-runs',
      contenders: 8,
      winners: blockedWhileNewRuns,
      at: new Date().toISOString(),
    });
    const preferenceSql = new SQL(url, { max: 1 });
    let collectorPreferences: { name: string; value: unknown }[] = [];
    try {
      const workspaceId = (await workspaceIdOf(preferenceSql, workspaceSlug)) as string;
      collectorPreferences = (await withWorkspace(preferenceSql, workspaceId, (tx) =>
        tx.unsafe(
          "SELECT name, value FROM control_preferences WHERE name LIKE 'collector.%' ORDER BY name",
        ),
      )) as { name: string; value: unknown }[];
    } finally {
      await preferenceSql.close();
    }
    // Count the writers from measured state, not from an assumption: the
    // lock must still be held and exactly one collector preference active.
    const lockHeldAtEnd = await collectorLockHeld(url);
    const activeCollectors = collectorPreferences.filter(
      (row) => (row.value as { active?: boolean } | null)?.active === true,
    ).length;
    const finalCollectors = lockHeldAtEnd ? activeCollectors : 0;
    check('only one collector runs after the handoff', finalCollectors === 1, 'one writer', {
      extraWinners: blockedWhileNewRuns.length,
      lockHeld: lockHeldAtEnd,
      activeCollectors,
      finalCollectors,
    });
    await releaseCollectorLock(newCollector);
    const fairRound = await contendOnce(url, 8, 100);
    events.push({ event: 'contention-after-release', contenders: 8, winners: fairRound });
    check(
      'an exclusive lock has exactly one winner per round',
      fairRound.length === 1,
      1,
      fairRound.length,
    );
    evidence.cutover = {
      events,
      blockedWhileNewRuns,
      fairRound,
      finalCollectors,
      preferences: collectorPreferences,
    };
  });
}

let failure: unknown;
try {
  await rehearse();
} catch (error) {
  failure = error;
  evidence.failures.push(error instanceof Error ? error.message : String(error));
} finally {
  evidence.finishedAt = new Date().toISOString();
  writeFileSync(join(scratch, 'evidence.json'), JSON.stringify(evidence, null, 2) + '\n');
  if (!keepDatabases) {
    await Promise.allSettled(
      [databaseName, quarantineDatabase, reconnectDatabase, reconnectOkDatabase].map((name) =>
        dropDatabase(adminUrl, name),
      ),
    );
  }
}

const passed = evidence.checks.filter((item) => item.ok).length;
console.log(
  JSON.stringify({
    event: 'rehearsal.done',
    passed,
    checks: evidence.checks.length,
    failures: evidence.failures,
    timings: evidence.timings,
    evidence: join(scratch, 'evidence.json'),
  }),
);
if (failure !== undefined || evidence.failures.length > 0) {
  console.error(failure instanceof Error ? failure.stack : String(failure ?? 'Checks failed'));
  process.exitCode = 1;
}
