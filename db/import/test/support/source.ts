import { Database } from 'bun:sqlite';
import { createCipheriv } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runExport, type ExportResult } from '@ostia/worker/export';

/** The Wave 0 hosted-D1 fixture, relative to this package. */
export const D1_FIXTURE = join(import.meta.dir, '../../../../fixtures/migration/wave0/hosted-d1');
export const CREDENTIAL_FIXTURE = join(
  import.meta.dir,
  '../../../../fixtures/migration/wave0/credentials',
);

/** The documented fixture passphrases; never real secrets. */
export const EXPORT_PASSPHRASE = 'fixture-export-key-not-a-secret';
export const HUB_STATE_KEY = Buffer.alloc(32, 7).toString('base64url');
export const HUB_MASTER_KEY = 'fixture-master-key-not-a-secret';
export const OWNER = 'fixture-workspace';

type FixtureDocument = {
  tables: Record<string, { columns: string[]; rows: Record<string, unknown>[] }>;
};

function quote(name: string): string {
  return '"' + name.replaceAll('"', '""') + '"';
}

/**
 * Materializes the Wave 0 D1 fixture as a SQLite file and lets a test patch it.
 *
 * Patching happens on the copy, never on the committed fixture: the fixture is
 * regenerated from Hub and checked by scripts/migration/wave0-fixtures.mjs.
 */
export function buildD1(path: string, patch?: (db: Database) => void): void {
  const db = new Database(path);
  try {
    db.exec(readFileSync(join(D1_FIXTURE, 'schema.sql'), 'utf8'));
    const document = JSON.parse(
      readFileSync(join(D1_FIXTURE, 'rows.json'), 'utf8'),
    ) as FixtureDocument;
    for (const [table, { columns, rows }] of Object.entries(document.tables)) {
      const statement = db.query(
        'INSERT INTO ' +
          quote(table) +
          ' (' +
          columns.map(quote).join(', ') +
          ') VALUES (' +
          columns.map(() => '?').join(', ') +
          ')',
      );
      for (const row of rows) statement.run(...(columns.map((column) => row[column]) as never[]));
    }
    patch?.(db);
  } finally {
    db.close();
  }
}

/** Encrypts one hosted D1 field the way Hub's state service did. */
export function encryptHostedField(
  value: string,
  row: { provider: string; capability: string; field: string; accountId?: string },
  encodedKey: string,
): string {
  const key = Buffer.from(encodedKey, 'base64url');
  const nonce = Buffer.alloc(12, 1);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  const context = [row.provider, row.capability, row.field];
  if (row.accountId && row.accountId !== 'default') context.push(row.accountId);
  cipher.setAAD(Buffer.from(JSON.stringify(context), 'utf8'));
  const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), data]).toString('base64url');
}

/** A Control data directory with the local Credentials document and pinned state. */
export function buildLocalDir(path: string): void {
  mkdirSync(path, { recursive: true });
  writeFileSync(
    join(path, 'credentials.json'),
    readFileSync(join(CREDENTIAL_FIXTURE, 'credentials.encrypted.json')),
  );
  writeFileSync(join(path, 'routing-pin.json'), '{"pin":"cloudflare"}\n');
  writeFileSync(
    join(path, 'quota-counter.json'),
    '{"cloudflare":{"notifications":{"default":12}}}\n',
  );
  writeFileSync(join(path, 'access-keys.sqlite'), 'SQLite format 3\u0000');
}

/** Runs the real Wave 7.1 exporter over the fixture source. */
export async function makeExport(
  directory: string,
  options: {
    patchD1?: (db: Database) => void;
    owner?: string;
    outDir?: string;
    ttlSeconds?: number;
    now?: () => Date;
  } = {},
): Promise<ExportResult> {
  mkdirSync(directory, { recursive: true });
  const d1 = join(directory, 'hosted-d1.sqlite');
  buildD1(d1, options.patchD1);
  const local = join(directory, 'local');
  buildLocalDir(local);
  return await runExport({
    d1Path: d1,
    localDir: local,
    outDir: options.outDir ?? join(directory, 'export'),
    owner: options.owner ?? OWNER,
    ttlSeconds: options.ttlSeconds ?? 3600,
    passphrase: EXPORT_PASSPHRASE,
    ...(options.now === undefined ? {} : { now: options.now }),
  });
}

/**
 * Flips one byte inside one bundle partition and rewrites the manifest so the
 * snapshot still authenticates: only the partition's own content checksum can
 * catch it. This is the QA 7.1 case (an in-place update that keeps counts).
 */
export async function tamperUnit(
  exportDir: string,
  unitId: string,
  workDir: string,
): Promise<void> {
  const { decryptSnapshot, encryptSnapshot, sha256Hex, snapshotAad } =
    await import('@ostia/worker/export');
  const manifestPath = join(exportDir, 'manifest.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
    formatVersion: number;
    owner: { workspace: string };
    ttl: { expiresAt: string };
    totals: { checksum: string };
    units: { id: string; bytes: number }[];
    snapshot: {
      path: string;
      bundle: { formatVersion: number; bytes: number; checksum: string };
      cipher: Record<string, unknown>;
    };
  };
  mkdirSync(workDir, { recursive: true });
  const bundlePath = join(workDir, 'bundle.jsonl');
  await decryptSnapshot({
    inputPath: join(exportDir, manifest.snapshot.path),
    outputPath: bundlePath,
    passphrase: EXPORT_PASSPHRASE,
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
    passphrase: EXPORT_PASSPHRASE,
    aad: snapshotAad({
      formatVersion: manifest.formatVersion,
      owner: manifest.owner.workspace,
      ttlExpiresAt: manifest.ttl.expiresAt,
      contentChecksum: manifest.totals.checksum,
    }),
  });
  writeFileSync(
    join(exportDir, manifest.snapshot.path),
    readFileSync(join(workDir, 'tampered.enc')),
  );
  manifest.snapshot.bundle.bytes = bundle.length;
  manifest.snapshot.bundle.checksum = sha256Hex(bundle);
  manifest.snapshot.cipher = { ...manifest.snapshot.cipher, ...cipher };
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
}
