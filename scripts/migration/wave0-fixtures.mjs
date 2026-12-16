#!/usr/bin/env bun
/**
 * Wave 0.4 - generate and check the redacted migration fixtures.
 *
 * Generated fixtures:
 *   fixtures/migration/wave0/hosted-d1/schema.sql   final D1 schema after all migrations
 *   fixtures/migration/wave0/hosted-d1/rows.json    synthetic rows for every hosted table
 *   fixtures/migration/wave0/credentials/credentials.encrypted.json
 *
 * The D1 schema comes from applying Hub's real migrations to an in-memory
 * SQLite database; the rows are written here with obviously synthetic values.
 * The encrypted Credentials envelope is produced by Hub's own
 * encodeSecretDocument with a documented fixture master key, so the format is
 * real while the secret is not.
 *
 * Usage:
 *   bun scripts/migration/wave0-fixtures.mjs --write   # regenerate
 *   bun scripts/migration/wave0-fixtures.mjs --check   # verify every JSON fixture
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { Database } from 'bun:sqlite';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url)).replace(/\/$/u, '');
const hubDir = process.env.HUB_DIR ?? '/home/xiro/workspace/hub';
const fixtureRoot = join(root, 'fixtures/migration/wave0');
const baselineSha = 'c73fb6313f0037290c0f4356d7d383545aa036d6';
const fixtureMasterKey = 'fixture-master-key-not-a-secret';
const args = new Set(process.argv.slice(2));

function fail(message) {
  console.error(message);
  process.exit(1);
}

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? walk(path) : [path];
  });
}

// --- hosted D1 -----------------------------------------------------------------
const migrationDir = join(hubDir, 'control/state/migrations');

/** Synthetic rows, keyed by the final table name. Every value is invented. */
const hostedRows = {
  provider_accounts: [
    {
      provider: 'cloudflare',
      id: '00000000-0000-4000-8000-00000000000a',
      label: 'fixture-account',
      note: null,
      email: 'fixture@example.com',
    },
    { provider: 'resend', id: 'default', label: 'default', note: 'fixture account', email: null },
  ],
  credentials: [
    {
      provider: 'cloudflare',
      account_id: '00000000-0000-4000-8000-00000000000a',
      capability: 'notifications',
      field: 'cloudflareApiToken',
      ciphertext: 'v2.fixture.not-a-real-envelope',
    },
    {
      provider: 'oracle-cloud',
      account_id: 'default',
      capability: 'storage',
      field: 'oraclePrivateKey',
      ciphertext: 'v2.fixture.not-a-real-envelope',
    },
  ],
  quota_counts: [
    {
      provider: 'cloudflare',
      account_id: '00000000-0000-4000-8000-00000000000a',
      capability: 'notifications',
      window_start: 1765843200,
      used: 12,
    },
  ],
  quota_window: [{ id: 1, started_at: 1765843200 }],
  exhausted_quotas: [
    { provider: 'resend', account_id: 'default', capability: 'notifications', until: 1765929600 },
  ],
  routing_state: [{ id: 1, pin: 'cloudflare', rotation: 3 }],
  routing_decisions: [
    {
      id: 1,
      provider: 'cloudflare',
      capability: 'notifications',
      reason: 'pinned',
      headroom_percent: 42.5,
      outcome: 'sent',
      detail: 'fixture decision',
      created_at: '2026-12-16T00:00:00.000Z',
      account: 'default',
      request_id: 'fixture-request-1',
      operation: 'notify',
      final: 1,
    },
    {
      id: 2,
      provider: 'resend',
      capability: 'notifications',
      reason: 'fallback',
      headroom_percent: null,
      outcome: 'failed',
      detail: 'Provider quota rejected',
      created_at: '2026-12-16T00:05:00.000Z',
      account: 'default',
      request_id: 'fixture-request-2',
      operation: 'notify',
      final: 1,
    },
  ],
  quota_observations: [
    {
      provider: 'cloudflare',
      account: 'default',
      capability: 'notifications',
      bucket: 'monthly',
      observed_at: '2026-12-16T00:00:00.000Z',
      headroom: 42.5,
      used: 88,
      quota_limit: 100,
      measurement: '{"source":"fixture"}',
    },
  ],
  control_changes: [
    {
      id: 1,
      category: 'flow-policy',
      subject: 'firecrawl.search.balanced-control',
      before_value: 'disabled',
      after_value: 'enabled',
      actor: 'fixture-operator',
      created_at: '2026-12-16T00:00:00.000Z',
    },
  ],
  quota_limit_baseline: [{ subject: 'cloudflare:notifications:default', quota_limit: '100' }],
  health_observations: [
    {
      id: 1,
      component: 'proxy',
      status: 'healthy',
      summary: 'fixture observation',
      checked_at: '2026-12-16T00:00:00.000Z',
    },
  ],
  access_keys: [
    {
      id: 'fixture-key-id',
      digest: 'f'.repeat(64),
      record:
        '{"key":{"id":"fixture-key-id","label":"Fixture key","type":"gateway","operation":"search","catalogId":"firecrawl.search.balanced-control","accounts":[],"allAccounts":true,"createdAt":"2026-12-16T00:00:00.000Z","expiresAt":"2026-12-17T00:00:00.000Z","revokedAt":null}}',
      created_at: '2026-12-16T00:00:00.000Z',
      expires_at: '2026-12-17T00:00:00.000Z',
      revoked_at: null,
    },
    {
      id: 'fixture-r2-key-id',
      digest: null,
      record:
        '{"key":{"id":"fixture-r2-key-id","label":"Fixture R2 key","type":"r2","account":"default","bucket":"fixture-bucket","jurisdiction":"default","permission":"read","catalogId":"cloudflare.r2.single-native","createdAt":"2026-12-16T00:00:00.000Z","expiresAt":"2026-12-17T00:00:00.000Z","revokedAt":null},"providerToken":{"accountId":"0123456789abcdef0123456789abcdef","tokenId":"fixture-native-token-id"}}',
      created_at: '2026-12-16T00:00:00.000Z',
      expires_at: '2026-12-17T00:00:00.000Z',
      revoked_at: null,
    },
  ],
  control_records: [
    {
      collection: 'mcp-authorizations',
      key: '00000000-0000-4000-8000-00000000000b',
      version: 0,
      value:
        '{"id":"00000000-0000-4000-8000-00000000000b","clientId":"fixture-client-id","clientName":"Fixture MCP Client","subject":"fixture-operator","level":"read","services":[{"provider":"cloudflare","capability":"storage","fullAccounts":true,"accountIds":[]}],"createdAt":"2026-12-16T00:00:00.000Z","revokedAt":null}',
      changed_at: 1765843200,
    },
    {
      collection: 'key-retirements',
      key: 'fixture-r2-key-id',
      version: 1,
      value: '{"retryAt":1765843260000,"failed":false}',
      changed_at: 1765843200,
    },
  ],
  collector_runs: [
    {
      id: 1,
      last_attempt_at: '2026-12-16T00:00:00.000Z',
      last_success_at: '2026-12-16T00:00:00.000Z',
      last_error_at: null,
      last_error: null,
    },
  ],
};

function hostedD1() {
  if (!existsSync(migrationDir))
    fail('Missing ' + migrationDir + '. Set HUB_DIR to a Hub checkout.');
  const database = new Database(':memory:');
  const migrations = readdirSync(migrationDir)
    .filter((name) => name.endsWith('.sql'))
    .sort();
  for (const migration of migrations) {
    database.exec(readFileSync(join(migrationDir, migration), 'utf8'));
  }
  for (const [table, rows] of Object.entries(hostedRows)) {
    const columns = database
      .query('PRAGMA table_info(' + table + ')')
      .all()
      .map((column) => column.name);
    // The migrations seed routing_state; the fixture replaces it with its own row.
    database.exec('DELETE FROM ' + table);
    for (const row of rows) {
      const unknown = Object.keys(row).filter((name) => !columns.includes(name));
      if (unknown.length) fail(table + ': unknown columns ' + unknown.join(', '));
      const names = Object.keys(row);
      database
        .query(
          'INSERT INTO ' +
            table +
            ' (' +
            names.join(', ') +
            ') VALUES (' +
            names.map(() => '?').join(', ') +
            ')',
        )
        .run(...names.map((name) => row[name]));
    }
  }
  // Tables must be created before their indexes, so order by that dependency
  // rather than by object type. The schema is re-applied below to prove it.
  const objects = database
    .query(
      "SELECT type, name, sql FROM sqlite_master WHERE type IN ('table','index') AND name NOT LIKE 'sqlite_%' ORDER BY type = 'index', name",
    )
    .all();
  const schema = [
    '-- Redacted Wave 0.4 fixture: hosted Control D1 schema.',
    '-- Source: xirothedev/hub@' + baselineSha + ' control/state/migrations/*.sql (7 migrations).',
    '-- Redaction: schema only; no data. Rows live in rows.json with synthetic values.',
    '',
    ...objects.map((object) => object.sql + ';'),
    '',
  ].join('\n');
  const replay = new Database(':memory:');
  try {
    replay.exec(schema);
  } catch (error) {
    fail('schema.sql does not re-apply to an empty database: ' + error.message);
  }
  const replayed = replay
    .query(
      "SELECT type, name FROM sqlite_master WHERE type IN ('table','index') AND name NOT LIKE 'sqlite_%' ORDER BY type, name",
    )
    .all();
  replay.close();
  const expected = objects
    .map(({ type, name }) => ({ type, name }))
    .sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name));
  if (JSON.stringify(replayed) !== JSON.stringify(expected))
    fail('schema.sql does not re-apply to an empty database');
  const tables = {};
  for (const { name } of objects.filter((object) => object.type === 'table')) {
    const columns = database
      .query('PRAGMA table_info(' + name + ')')
      .all()
      .map((column) => column.name);
    const rows = database.query('SELECT * FROM ' + name).all();
    tables[name] = { columns, rows };
  }
  database.close();
  return {
    schema,
    document: {
      _provenance: {
        repository: 'xirothedev/hub',
        sha: baselineSha,
        source: 'control/state/migrations/*.sql applied to in-memory SQLite',
        generatedBy: 'scripts/migration/wave0-fixtures.mjs',
        redaction:
          'Every row is invented: fixture labels, zero-padded IDs, and ciphertext placeholders. No production row was read.',
      },
      tables,
    },
  };
}

// --- Credentials ----------------------------------------------------------------
async function secretDocument() {
  const modulePath = join(hubDir, 'control/api/src/credentials/secret-document.ts');
  if (!existsSync(modulePath)) fail('Missing ' + modulePath + '. Set HUB_DIR to a Hub checkout.');
  return import(modulePath);
}

async function encryptedCredentials(check) {
  const path = join(fixtureRoot, 'credentials/credentials.encrypted.json');
  const plaintextPath = join(fixtureRoot, 'credentials/credentials.plaintext.json');
  const plaintext = JSON.parse(readFileSync(plaintextPath, 'utf8'));
  const { encodeSecretDocument, decodeSecretDocument } = await secretDocument();
  if (check) {
    if (!existsSync(path)) fail('Missing ' + path + '; run with --write first.');
    const decoded = decodeSecretDocument(readFileSync(path, 'utf8'), fixtureMasterKey);
    if (JSON.stringify(decoded) !== JSON.stringify(plaintext))
      fail(path + ' does not decrypt to credentials.plaintext.json');
    const envelope = readFileSync(path, 'utf8');
    for (const value of JSON.stringify(plaintext).match(/"[^"]{8,}"/gu) ?? []) {
      if (envelope.includes(value)) fail(path + ' leaks a plaintext value ' + value);
    }
    return { path, verified: true };
  }
  return { path, content: encodeSecretDocument(plaintext, fixtureMasterKey) + '\n' };
}

// --- main ------------------------------------------------------------------------
const check = args.has('--check');
if (!check && !args.has('--write')) fail('Pass --write or --check.');

const d1 = hostedD1();
const encrypted = await encryptedCredentials(check);

if (check) {
  const schemaPath = join(fixtureRoot, 'hosted-d1/schema.sql');
  const rowsPath = join(fixtureRoot, 'hosted-d1/rows.json');
  if (readFileSync(schemaPath, 'utf8') !== d1.schema) fail(schemaPath + ' is stale; run --write.');
  if (readFileSync(rowsPath, 'utf8') !== JSON.stringify(d1.document, null, 2) + '\n')
    fail(rowsPath + ' is stale; run --write.');
  const json = walk(fixtureRoot).filter((path) => path.endsWith('.json'));
  for (const path of json) JSON.parse(readFileSync(path, 'utf8'));
  console.log(
    'Checked ' +
      json.length +
      ' JSON fixtures and the D1 schema; the encrypted envelope decrypts to the plaintext fixture.',
  );
} else {
  mkdirSync(join(fixtureRoot, 'hosted-d1'), { recursive: true });
  writeFileSync(join(fixtureRoot, 'hosted-d1/schema.sql'), d1.schema);
  writeFileSync(
    join(fixtureRoot, 'hosted-d1/rows.json'),
    JSON.stringify(d1.document, null, 2) + '\n',
  );
  mkdirSync(dirname(encrypted.path), { recursive: true });
  writeFileSync(encrypted.path, encrypted.content);
  const counts = {};
  for (const path of walk(fixtureRoot)) {
    const top = relative(fixtureRoot, path).split('/')[0];
    counts[top] = (counts[top] ?? 0) + 1;
  }
  console.log('Wrote hosted-d1/{schema.sql,rows.json} and credentials/credentials.encrypted.json.');
  console.log('Fixture files by directory: ' + JSON.stringify(counts));
}
