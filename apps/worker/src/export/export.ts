import { Database } from 'bun:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { writeBundle } from './bundle';
import {
  BUNDLE_FORMAT_VERSION,
  canonicalJson,
  EXPORT_FORMAT_VERSION,
  EXPORT_TOOL_NAME,
  EXPORT_TOOL_VERSION,
  MIN_PASSPHRASE_LENGTH,
  RANDOMIZED_MANIFEST_FIELDS,
  rollupChecksum,
  sha256Hex,
} from './format';
import {
  D1_TABLES,
  HUB_D1_SCHEMA_VERSION,
  KNOWN_LOCAL_FILES,
  LOCAL_STORAGE_NAMESPACE,
  namespaceOfTable,
} from './inventory';
import { encryptSnapshot, SNAPSHOT_KDF } from './snapshot';
import type { Checkpoint, Manifest, NamespaceSummary, UnitEntry } from './types';

export type ExportOptions = {
  /** A D1-compatible SQLite database file, opened read-only. */
  d1Path?: string;
  /** Hub's CONTROL_DATA_DIR, read-only. */
  localDir?: string;
  /** The export directory; put it under .scratch in this repository. */
  outDir: string;
  /** The target Workspace the snapshot is for, recorded in the manifest. */
  owner: string;
  ttlSeconds: number;
  /** The snapshot passphrase; never passed on the command line. */
  passphrase: string;
  /** Replace an earlier export in outDir instead of refusing it. */
  fresh?: boolean;
  /** Keep the plaintext parts and checkpoint after a successful export. */
  keepParts?: boolean;
  /** Injected clock for tests. */
  now?: () => Date;
  /** Called after each unit is checkpointed; a throw interrupts the export. */
  onUnit?: (unit: UnitEntry) => void | Promise<void>;
  log?: (event: Record<string, unknown>) => void;
};

export type ExportResult = {
  manifest: Manifest;
  manifestPath: string;
  snapshotPath: string;
  resumedUnits: number;
  exportedUnits: number;
};

type Column = {
  cid: number;
  name: string;
  type: string;
  notnull: number;
  dflt_value: unknown;
  pk: number;
};

type UnitDescriptor = {
  id: string;
  namespace: string;
  kind: UnitEntry['kind'];
  source: string;
  partPath: string;
  export: () => UnitEntry;
};

type LocalFile = { path: string; size: number; mtimeMs: number };

const MANIFEST = 'manifest.json';
const CHECKPOINT = 'checkpoint.json';
const PARTS = 'parts';
const SNAPSHOT_DIR = 'snapshot';
const SNAPSHOT_FILE = 'export.snapshot.enc';
const BUFFER_BYTES = 1024 * 1024;

function quoteIdent(name: string): string {
  return '"' + name.replaceAll('"', '""') + '"';
}

function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function writeAtomic(path: string, content: string): void {
  const temporary = path + '.tmp';
  writeFileSync(temporary, content);
  renameSync(temporary, path);
}

function fileChecksum(path: string): string {
  const hash = createHash('sha256');
  const fd = openSync(path, 'r');
  const buffer = Buffer.alloc(BUFFER_BYTES);
  try {
    for (;;) {
      const read = readSync(fd, buffer, 0, buffer.length, null);
      if (read === 0) break;
      hash.update(buffer.subarray(0, read));
    }
  } finally {
    closeSync(fd);
  }
  return 'sha256:' + hash.digest('hex');
}

function tableColumns(db: Database, table: string): Column[] {
  return db.query<Column, []>('PRAGMA table_info(' + quoteIdent(table) + ')').all();
}

function databaseTables(db: Database): string[] {
  return db
    .query<{ name: string }, []>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .all()
    .map(({ name }) => name);
}

function schemaChecksum(db: Database): string {
  const tables = D1_TABLES.map((table) => ({
    table,
    columns: tableColumns(db, table).map(({ name, type, notnull, pk, dflt_value }) => ({
      name,
      type,
      notnull: notnull === 1,
      pk,
      default: dflt_value,
    })),
  }));
  return sha256Hex(canonicalJson(tables));
}

function verifySchema(db: Database): void {
  const actual = databaseTables(db);
  const expected = [...D1_TABLES].sort();
  const missing = expected.filter((table) => !actual.includes(table));
  const extra = actual.filter((table) => !expected.includes(table));
  if (missing.length > 0 || extra.length > 0) {
    throw new Error(
      'The D1 schema is not Hub Control ' +
        HUB_D1_SCHEMA_VERSION +
        ' (missing: ' +
        (missing.join(', ') || 'none') +
        '; unexpected: ' +
        (extra.join(', ') || 'none') +
        ')',
    );
  }
}

function d1Fingerprint(db: Database): string {
  const tables = D1_TABLES.map((table) => ({
    table,
    rows:
      db.query<{ n: number }, []>('SELECT count(*) AS n FROM ' + quoteIdent(table)).get()?.n ?? 0,
  }));
  return sha256Hex(
    canonicalJson({
      kind: 'hosted-d1',
      schemaVersion: HUB_D1_SCHEMA_VERSION,
      schema: schemaChecksum(db),
      tables,
    }),
  );
}

function walkLocalFiles(directory: string): LocalFile[] {
  const files: LocalFile[] = [];
  const visit = (path: string): void => {
    const entries = readdirSync(path, { withFileTypes: true }).sort((a, b) =>
      compareIds(a.name, b.name),
    );
    for (const entry of entries) {
      const child = join(path, entry.name);
      if (entry.isDirectory()) visit(child);
      else if (entry.isFile()) {
        const stat = statSync(child);
        files.push({
          path: relative(directory, child).split('\\').join('/'),
          size: stat.size,
          mtimeMs: stat.mtimeMs,
        });
      }
    }
  };
  visit(directory);
  return files.sort((a, b) => compareIds(a.path, b.path));
}

function localFingerprint(files: readonly LocalFile[]): string {
  return sha256Hex(
    canonicalJson({
      kind: 'local-storage',
      files: files.map(({ path, size, mtimeMs }) => ({ path, size, mtimeMs: Math.round(mtimeMs) })),
    }),
  );
}

function sourceFingerprint(d1: string | undefined, local: string | undefined): string {
  return sha256Hex(canonicalJson({ d1: d1 ?? null, local: local ?? null }));
}

function exportTable(db: Database, table: string, partPath: string): UnitEntry {
  const columns = tableColumns(db, table);
  const order = columns
    .filter(({ pk }) => pk > 0)
    .sort((a, b) => a.pk - b.pk)
    .map(({ name }) => quoteIdent(name));
  const statement = db.query(
    'SELECT * FROM ' + quoteIdent(table) + ' ORDER BY ' + (order.join(', ') || 'rowid'),
  );
  const hash = createHash('sha256');
  const fd = openSync(partPath + '.tmp', 'w');
  let records = 0;
  let bytes = 0;
  let buffer: string[] = [];
  let buffered = 0;
  const flush = () => {
    if (buffer.length === 0) return;
    const text = buffer.join('');
    writeSync(fd, text);
    bytes += Buffer.byteLength(text);
    buffer = [];
    buffered = 0;
  };
  try {
    for (const row of statement.iterate() as IterableIterator<Record<string, unknown>>) {
      const line = canonicalJson(row) + '\n';
      hash.update(line);
      buffer.push(line);
      buffered += Buffer.byteLength(line);
      records += 1;
      if (buffered >= BUFFER_BYTES) flush();
    }
    flush();
  } finally {
    closeSync(fd);
  }
  renameSync(partPath + '.tmp', partPath);
  return {
    id: 'd1:' + table,
    namespace: namespaceOfTable(table),
    kind: 'table',
    source: table,
    records,
    bytes,
    checksum: 'sha256:' + hash.digest('hex'),
    columns: columns.map(({ name }) => name),
  };
}

function exportFile(sourcePath: string, partPath: string, relativePath: string): UnitEntry {
  mkdirSync(dirname(partPath), { recursive: true });
  const hash = createHash('sha256');
  const input = openSync(sourcePath, 'r');
  const output = openSync(partPath + '.tmp', 'w');
  const buffer = Buffer.alloc(BUFFER_BYTES);
  let bytes = 0;
  try {
    for (;;) {
      const read = readSync(input, buffer, 0, buffer.length, null);
      if (read === 0) break;
      const chunk = buffer.subarray(0, read);
      hash.update(chunk);
      writeSync(output, chunk);
      bytes += read;
    }
  } finally {
    closeSync(input);
    closeSync(output);
  }
  renameSync(partPath + '.tmp', partPath);
  return {
    id: 'local:' + relativePath,
    namespace: LOCAL_STORAGE_NAMESPACE,
    kind: 'file',
    source: relativePath,
    records: 1,
    bytes,
    checksum: 'sha256:' + hash.digest('hex'),
  };
}

function summarize(units: readonly UnitEntry[]): NamespaceSummary {
  return {
    units: units.length,
    records: units.reduce((total, unit) => total + unit.records, 0),
    bytes: units.reduce((total, unit) => total + unit.bytes, 0),
    checksum: rollupChecksum(units),
  };
}

function namespaceSummaries(units: readonly UnitEntry[]): Record<string, NamespaceSummary> {
  const grouped = new Map<string, UnitEntry[]>();
  for (const unit of units) {
    const list = grouped.get(unit.namespace) ?? [];
    list.push(unit);
    grouped.set(unit.namespace, list);
  }
  return Object.fromEntries(
    [...grouped.entries()]
      .sort(([a], [b]) => compareIds(a, b))
      .map(([name, list]) => [name, summarize(list)]),
  );
}

function snapshotAad(input: {
  formatVersion: number;
  owner: string;
  ttlExpiresAt: string;
  contentChecksum: string;
}): string {
  return canonicalJson({
    formatVersion: input.formatVersion,
    owner: input.owner,
    ttlExpiresAt: input.ttlExpiresAt,
    contentChecksum: input.contentChecksum,
  });
}

function readCheckpoint(path: string): Checkpoint | undefined {
  if (!existsSync(path)) return undefined;
  return JSON.parse(readFileSync(path, 'utf8')) as Checkpoint;
}

function overlaps(a: string, b: string): boolean {
  const first = resolve(a);
  const second = resolve(b);
  return first === second || first.startsWith(second + '/') || second.startsWith(first + '/');
}

/**
 * Exports Hub's hosted Control state into an encrypted, versioned snapshot.
 *
 * Units are exported one at a time and checkpointed, so an interrupted run
 * resumes where it stopped. The manifest is reproducible for the same source
 * data except the fields listed in run.randomized.
 */
export async function runExport(options: ExportOptions): Promise<ExportResult> {
  const log = options.log ?? (() => {});
  const now = options.now ?? (() => new Date());
  const owner = options.owner.trim();
  if (!owner) throw new Error('The owner Workspace is required');
  if (options.ttlSeconds <= 0) throw new Error('The TTL must be positive');
  if (options.passphrase.length < MIN_PASSPHRASE_LENGTH) {
    throw new Error(
      'The export passphrase must be at least ' + MIN_PASSPHRASE_LENGTH + ' characters',
    );
  }
  if (!options.d1Path && !options.localDir) {
    throw new Error('Pass a D1 database, a local directory, or both');
  }
  if (options.localDir && overlaps(options.localDir, options.outDir)) {
    throw new Error('The output directory must not overlap the local storage directory');
  }

  const outDir = options.outDir;
  const localDir = options.localDir;
  const manifestPath = join(outDir, MANIFEST);
  const checkpointPath = join(outDir, CHECKPOINT);
  const partsDir = join(outDir, PARTS);
  const snapshotPath = join(outDir, SNAPSHOT_DIR, SNAPSHOT_FILE);
  mkdirSync(outDir, { recursive: true });
  if (existsSync(manifestPath)) {
    if (!options.fresh)
      throw new Error(outDir + ' already contains an export; pass fresh to replace it');
    rmSync(join(outDir, SNAPSHOT_DIR), { recursive: true, force: true });
    rmSync(manifestPath, { force: true });
  }
  if (options.fresh) {
    rmSync(partsDir, { recursive: true, force: true });
    rmSync(checkpointPath, { force: true });
  }

  const db = options.d1Path ? new Database(options.d1Path, { readonly: true }) : undefined;
  try {
    if (db) verifySchema(db);
    if (localDir && !existsSync(localDir)) {
      throw new Error('The local storage directory does not exist: ' + localDir);
    }
    const localFiles = localDir ? walkLocalFiles(localDir) : [];
    const fingerprint = sourceFingerprint(
      db ? d1Fingerprint(db) : undefined,
      localDir ? localFingerprint(localFiles) : undefined,
    );
    const checkpoint = readCheckpoint(checkpointPath);
    if (checkpoint) {
      const mismatch =
        checkpoint.formatVersion !== EXPORT_FORMAT_VERSION
          ? 'format version'
          : checkpoint.toolVersion !== EXPORT_TOOL_VERSION
            ? 'tool version'
            : checkpoint.sourceFingerprint !== fingerprint
              ? 'source data'
              : checkpoint.owner !== owner
                ? 'owner'
                : checkpoint.ttlSeconds !== options.ttlSeconds
                  ? 'TTL'
                  : undefined;
      if (mismatch) {
        throw new Error(
          'The checkpoint in ' +
            outDir +
            ' belongs to a different ' +
            mismatch +
            '; pass fresh to start over',
        );
      }
    }
    const startedAt = checkpoint?.startedAt ?? now().toISOString();
    const completed: Record<string, UnitEntry> = checkpoint?.completed ?? {};
    log({
      event: 'export.start',
      outDir,
      owner,
      ttlSeconds: options.ttlSeconds,
      resumed: Object.keys(completed).length,
    });

    const descriptors: UnitDescriptor[] = [];
    if (db) {
      mkdirSync(join(partsDir, 'd1'), { recursive: true });
      for (const table of D1_TABLES) {
        const partPath = join(partsDir, 'd1', table + '.jsonl');
        descriptors.push({
          id: 'd1:' + table,
          namespace: namespaceOfTable(table),
          kind: 'table',
          source: table,
          partPath,
          export: () => exportTable(db, table, partPath),
        });
      }
    }
    if (localDir) {
      for (const file of localFiles) {
        const partPath = join(partsDir, 'local', file.path);
        descriptors.push({
          id: 'local:' + file.path,
          namespace: LOCAL_STORAGE_NAMESPACE,
          kind: 'file',
          source: file.path,
          partPath,
          export: () => exportFile(join(localDir, file.path), partPath, file.path),
        });
      }
    }

    const partPaths = new Map<string, string>();
    let resumedUnits = 0;
    let exportedUnits = 0;
    const units: UnitEntry[] = [];
    for (const descriptor of descriptors) {
      const previous = completed[descriptor.id];
      if (previous) {
        if (
          !existsSync(descriptor.partPath) ||
          fileChecksum(descriptor.partPath) !== previous.checksum
        ) {
          throw new Error(
            'The checkpointed part ' +
              descriptor.partPath +
              ' is missing or changed; pass fresh to start over',
          );
        }
        partPaths.set(previous.id, descriptor.partPath);
        units.push(previous);
        resumedUnits += 1;
        continue;
      }
      const unit = descriptor.export();
      completed[descriptor.id] = unit;
      writeAtomic(
        checkpointPath,
        JSON.stringify(
          {
            formatVersion: EXPORT_FORMAT_VERSION,
            toolVersion: EXPORT_TOOL_VERSION,
            sourceFingerprint: fingerprint,
            owner,
            ttlSeconds: options.ttlSeconds,
            startedAt,
            updatedAt: now().toISOString(),
            completed,
          } satisfies Checkpoint,
          null,
          2,
        ) + '\n',
      );
      partPaths.set(unit.id, descriptor.partPath);
      units.push(unit);
      exportedUnits += 1;
      log({
        event: 'export.unit',
        id: unit.id,
        records: unit.records,
        bytes: unit.bytes,
        checksum: unit.checksum,
      });
      await options.onUnit?.(unit);
    }
    units.sort((a, b) => compareIds(a.id, b.id));

    const namespaces = namespaceSummaries(units);
    const totals = summarize(units);
    const completedAt = now().toISOString();
    const ttlExpiresAt = new Date(
      Date.parse(completedAt) + options.ttlSeconds * 1000,
    ).toISOString();
    const aad = snapshotAad({
      formatVersion: EXPORT_FORMAT_VERSION,
      owner,
      ttlExpiresAt,
      contentChecksum: totals.checksum,
    });

    const bundlePath = join(outDir, SNAPSHOT_DIR, '.export.bundle.tmp');
    mkdirSync(join(outDir, SNAPSHOT_DIR), { recursive: true });
    const bundle = await writeBundle(
      units.map((entry) => {
        const partPath = partPaths.get(entry.id);
        if (!partPath) throw new Error('Missing part path for ' + entry.id);
        return { entry, partPath };
      }),
      { tool: { name: EXPORT_TOOL_NAME, version: EXPORT_TOOL_VERSION }, outPath: bundlePath },
    );
    log({ event: 'export.bundle', bytes: bundle.bytes, checksum: bundle.checksum });

    const cipher = await encryptSnapshot({
      inputPath: bundlePath,
      outputPath: snapshotPath + '.tmp',
      passphrase: options.passphrase,
      aad,
    });
    renameSync(snapshotPath + '.tmp', snapshotPath);
    rmSync(bundlePath, { force: true });

    const manifest: Manifest = {
      formatVersion: EXPORT_FORMAT_VERSION,
      tool: { name: EXPORT_TOOL_NAME, version: EXPORT_TOOL_VERSION },
      owner: { workspace: owner },
      ttl: { seconds: options.ttlSeconds, expiresAt: ttlExpiresAt },
      run: {
        id: randomUUID(),
        startedAt,
        completedAt,
        randomized: RANDOMIZED_MANIFEST_FIELDS,
      },
      source: {
        hostedD1: db
          ? {
              schemaVersion: HUB_D1_SCHEMA_VERSION,
              schemaChecksum: schemaChecksum(db),
              tables: D1_TABLES.length,
            }
          : null,
        localStorage: localDir
          ? {
              files: localFiles.length,
              knownFilesMissing: KNOWN_LOCAL_FILES.filter(
                (name) => !localFiles.some((file) => file.path === name),
              ),
            }
          : null,
      },
      namespaces,
      units,
      totals,
      snapshot: {
        path: SNAPSHOT_DIR + '/' + SNAPSHOT_FILE,
        bundle: {
          formatVersion: BUNDLE_FORMAT_VERSION,
          bytes: bundle.bytes,
          checksum: bundle.checksum,
        },
        cipher: {
          algorithm: 'aes-256-gcm',
          kdf: SNAPSHOT_KDF,
          aad,
          salt: cipher.salt,
          iv: cipher.iv,
          tag: cipher.tag,
          bytes: cipher.bytes,
          checksum: cipher.checksum,
        },
      },
    };
    writeAtomic(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
    if (!options.keepParts) {
      rmSync(partsDir, { recursive: true, force: true });
      rmSync(checkpointPath, { force: true });
    }
    log({
      event: 'export.complete',
      manifest: manifestPath,
      snapshot: snapshotPath,
      units: totals.units,
      records: totals.records,
      bytes: totals.bytes,
      checksum: totals.checksum,
      resumedUnits,
      exportedUnits,
    });
    return { manifest, manifestPath, snapshotPath, resumedUnits, exportedUnits };
  } finally {
    db?.close();
  }
}
