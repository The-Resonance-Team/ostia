import { Database } from 'bun:sqlite';
import { describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  D1_NAMESPACES,
  D1_TABLES,
  HUB_D1_SCHEMA_VERSION,
  decryptSnapshot,
  runExport,
  sha256Hex,
  type ExportOptions,
  type Manifest,
} from '../src/export';

const FIXTURE = join(import.meta.dir, '../../../fixtures/migration/wave0/hosted-d1');
const PASSPHRASE = 'fixture-export-key-not-a-secret';
const OWNER = 'fixture-workspace';
const TTL_SECONDS = 3600;

type FixtureDocument = {
  tables: Record<string, { columns: string[]; rows: Record<string, unknown>[] }>;
};

function fixtureDocument(): FixtureDocument {
  return JSON.parse(readFileSync(join(FIXTURE, 'rows.json'), 'utf8')) as FixtureDocument;
}

function quote(name: string): string {
  return '"' + name.replaceAll('"', '""') + '"';
}

/** Materializes the Wave 0 D1 fixture as a SQLite file, the way D1 stores it. */
function fixtureDatabase(path: string): void {
  const db = new Database(path);
  try {
    db.exec(readFileSync(join(FIXTURE, 'schema.sql'), 'utf8'));
    const document = fixtureDocument();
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
  } finally {
    db.close();
  }
}

/** A temp source: the fixture D1 database plus a small Control data directory. */
function setup(): string {
  const directory = mkdtempSync(join(tmpdir(), 'ostia-export-'));
  fixtureDatabase(join(directory, 'hosted-d1.sqlite'));
  const local = join(directory, 'local');
  mkdirSync(join(local, 'nested'), { recursive: true });
  writeFileSync(join(local, 'routing-pin.json'), '{"pin":"cloudflare"}\n');
  writeFileSync(join(local, 'credential-checks.key'), Buffer.from([0, 1, 2, 255]));
  writeFileSync(join(local, 'nested', 'observations.sqlite'), 'SQLite format 3\u0000');
  return directory;
}

function options(directory: string, overrides: Partial<ExportOptions> = {}): ExportOptions {
  return {
    d1Path: join(directory, 'hosted-d1.sqlite'),
    localDir: join(directory, 'local'),
    outDir: join(directory, 'out'),
    owner: OWNER,
    ttlSeconds: TTL_SECONDS,
    passphrase: PASSPHRASE,
    ...overrides,
  };
}

function readBundle(path: string) {
  const bytes = readFileSync(path);
  const newline = bytes.indexOf(0x0a);
  expect(newline).toBeGreaterThan(0);
  const header = JSON.parse(bytes.subarray(0, newline).toString('utf8')) as {
    formatVersion: number;
    units: { id: string; bytes: number; checksum: string }[];
  };
  const units = new Map<string, Buffer>();
  let offset = newline + 1;
  for (const unit of header.units) {
    units.set(unit.id, bytes.subarray(offset, offset + unit.bytes));
    offset += unit.bytes;
  }
  expect(offset).toBe(bytes.length);
  return { header, units, bytes };
}

/** The manifest fields the snapshot's authenticated context is built from. */
function binding(manifest: Manifest) {
  return {
    formatVersion: manifest.formatVersion,
    owner: manifest.owner.workspace,
    ttlExpiresAt: manifest.ttl.expiresAt,
    contentChecksum: manifest.totals.checksum,
  };
}

/** Drops the fields the manifest itself declares non-reproducible. */
function stripRandomized(manifest: Manifest): unknown {
  const copy = structuredClone(manifest) as unknown as Record<string, unknown>;
  for (const path of manifest.run.randomized) {
    const parts = path.split('.');
    let target = copy;
    for (const part of parts.slice(0, -1)) target = target[part] as Record<string, unknown>;
    delete target[parts[parts.length - 1] as string];
  }
  return copy;
}

describe('Wave 7.1 export', () => {
  test('the inventory covers every Wave 0 D1 table exactly once', () => {
    const db = new Database(':memory:');
    db.exec(readFileSync(join(FIXTURE, 'schema.sql'), 'utf8'));
    const tables = db
      .query<{ name: string }, []>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all()
      .map(({ name }) => name);
    db.close();
    expect(tables).toEqual([...D1_TABLES]);
    const assigned: string[] = Object.values(D1_NAMESPACES).flat();
    expect(assigned.length).toBe(new Set(assigned).size);
    expect(new Set(assigned)).toEqual(new Set(tables));
  });

  test('exports every hosted table and local file with counts and checksums', async () => {
    const directory = setup();
    try {
      const result = await runExport(options(directory));
      const { manifest } = result;
      expect(manifest.source.hostedD1?.schemaVersion).toBe(HUB_D1_SCHEMA_VERSION);
      expect(manifest.source.hostedD1?.tables).toBe(D1_TABLES.length);
      expect(manifest.source.localStorage?.files).toBe(3);
      expect(manifest.units.filter((unit) => unit.kind === 'table')).toHaveLength(D1_TABLES.length);
      expect(manifest.units.filter((unit) => unit.kind === 'file')).toHaveLength(3);

      const document = fixtureDocument();
      let rows = 0;
      for (const [table, { rows: tableRows }] of Object.entries(document.tables)) {
        rows += tableRows.length;
        expect(manifest.units.find((unit) => unit.id === 'd1:' + table)?.records).toBe(
          tableRows.length,
        );
      }
      expect(manifest.totals.records).toBe(rows + 3);
      expect(manifest.namespaces['local-storage']?.units).toBe(3);
      expect(existsSync(result.snapshotPath)).toBe(true);
      expect(JSON.parse(readFileSync(result.manifestPath, 'utf8'))).toEqual(manifest);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('records the owner and TTL in the manifest', async () => {
    const directory = setup();
    const now = new Date('2026-12-18T12:00:00.000Z');
    try {
      const result = await runExport(options(directory, { now: () => now, ttlSeconds: 7200 }));
      expect(result.manifest.owner).toEqual({ workspace: OWNER });
      expect(result.manifest.ttl).toEqual({
        seconds: 7200,
        expiresAt: '2026-12-18T14:00:00.000Z',
      });
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('a second export of the same data reproduces counts and checksums', async () => {
    const directory = setup();
    try {
      const first = await runExport(
        options(directory, {
          outDir: join(directory, 'out-1'),
          now: () => new Date('2026-12-18T00:00:00Z'),
        }),
      );
      const second = await runExport(
        options(directory, {
          outDir: join(directory, 'out-2'),
          now: () => new Date('2026-12-19T00:00:00Z'),
        }),
      );
      expect(second.manifest.totals).toEqual(first.manifest.totals);
      expect(second.manifest.namespaces).toEqual(first.manifest.namespaces);
      expect(second.manifest.snapshot.bundle).toEqual(first.manifest.snapshot.bundle);
      expect(stripRandomized(second.manifest)).toEqual(stripRandomized(first.manifest));
      expect(second.manifest.snapshot.cipher.checksum).not.toBe(
        first.manifest.snapshot.cipher.checksum,
      );
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('the encrypted snapshot decrypts to the recorded bundle', async () => {
    const directory = setup();
    try {
      const result = await runExport(options(directory));
      const bundlePath = join(directory, 'bundle.jsonl');
      await decryptSnapshot({
        inputPath: result.snapshotPath,
        outputPath: bundlePath,
        passphrase: PASSPHRASE,
        binding: binding(result.manifest),
      });
      const { header, units, bytes } = readBundle(bundlePath);
      expect(sha256Hex(bytes)).toBe(result.manifest.snapshot.bundle.checksum);
      expect(header.formatVersion).toBe(1);
      expect(header.units.map((unit) => unit.id)).toEqual(
        result.manifest.units.map((unit) => unit.id),
      );
      for (const unit of result.manifest.units) {
        const data = units.get(unit.id);
        expect(data).toBeDefined();
        expect(data?.length).toBe(unit.bytes);
        expect(sha256Hex(data as Buffer)).toBe(unit.checksum);
      }
      await expect(
        decryptSnapshot({
          inputPath: result.snapshotPath,
          outputPath: join(directory, 'wrong.jsonl'),
          passphrase: 'wrong-export-key-not-a-secret',
          binding: binding(result.manifest),
        }),
      ).rejects.toThrow();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('an expired, rebranded or tampered snapshot is rejected without plaintext', async () => {
    const directory = setup();
    try {
      const result = await runExport(options(directory));
      const context = binding(result.manifest);
      const output = join(directory, 'rejected.jsonl');

      await expect(
        decryptSnapshot({
          inputPath: result.snapshotPath,
          outputPath: output,
          passphrase: PASSPHRASE,
          binding: { ...context, owner: 'another-workspace' },
        }),
      ).rejects.toThrow();
      expect(existsSync(output)).toBe(false);
      expect(existsSync(output + '.tmp')).toBe(false);

      await expect(
        decryptSnapshot({
          inputPath: result.snapshotPath,
          outputPath: output,
          passphrase: PASSPHRASE,
          binding: context,
          now: () => new Date(Date.parse(context.ttlExpiresAt) + 1),
        }),
      ).rejects.toThrow(/expired/u);
      expect(existsSync(output)).toBe(false);

      await decryptSnapshot({
        inputPath: result.snapshotPath,
        outputPath: output,
        passphrase: PASSPHRASE,
        binding: context,
        now: () => new Date(Date.parse(context.ttlExpiresAt) - 1),
      });
      expect(existsSync(output)).toBe(true);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('an interrupted export resumes from its checkpoint', async () => {
    const directory = setup();
    try {
      const reference = await runExport(
        options(directory, { outDir: join(directory, 'reference') }),
      );
      let seen = 0;
      await expect(
        runExport(
          options(directory, {
            onUnit: () => {
              seen += 1;
              if (seen === 3) throw new Error('interrupted');
            },
          }),
        ),
      ).rejects.toThrow('interrupted');
      expect(existsSync(join(directory, 'out', 'manifest.json'))).toBe(false);
      expect(existsSync(join(directory, 'out', 'checkpoint.json'))).toBe(true);

      const resumed = await runExport(options(directory));
      expect(resumed.resumedUnits).toBe(3);
      expect(resumed.manifest.totals).toEqual(reference.manifest.totals);
      expect(resumed.manifest.units).toEqual(reference.manifest.units);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('a changed source refuses the old checkpoint', async () => {
    const directory = setup();
    try {
      let seen = 0;
      await expect(
        runExport(
          options(directory, {
            onUnit: () => {
              seen += 1;
              if (seen === 2) throw new Error('stop');
            },
          }),
        ),
      ).rejects.toThrow('stop');
      writeFileSync(join(directory, 'local', 'new-file.json'), '{}\n');
      await expect(runExport(options(directory))).rejects.toThrow(/different source data/u);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
