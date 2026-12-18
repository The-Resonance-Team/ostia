import { createDecipheriv, createHash, scryptSync } from 'node:crypto';
import { once } from 'node:events';
import {
  closeSync,
  createReadStream,
  createWriteStream,
  existsSync,
  fstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  writeSync,
} from 'node:fs';
import { join } from 'node:path';
import {
  BUNDLE_FORMAT_VERSION,
  SNAPSHOT_ENVELOPE_VERSION,
  SNAPSHOT_FORMAT_VERSION,
  SNAPSHOT_IV_BYTES,
  SNAPSHOT_MAGIC,
  SNAPSHOT_SALT_BYTES,
  SNAPSHOT_TAG_BYTES,
  canonicalJson,
  rollupChecksum,
  sha256Hex,
} from './format';
import type {
  BundleHeader,
  ExportManifest,
  OpenedSnapshot,
  OpenedUnit,
  PartitionFailure,
} from './types';

/**
 * Opens a Wave 7.1 export and verifies every partition before anything is
 * mapped.
 *
 * The manifest owns the run metadata, but the importer does not trust it: the
 * snapshot is authenticated against the manifest's owner, TTL and content
 * checksum, the bundle against its recorded checksum, and every partition
 * against its own content SHA-256. A partition that fails is quarantined
 * (never half-imported), which closes the QA 7.1 gap where a checkpoint could
 * hash only row counts and miss an in-place update.
 */

const HEADER_BYTES =
  Buffer.byteLength(SNAPSHOT_MAGIC) + 1 + SNAPSHOT_SALT_BYTES + SNAPSHOT_IV_BYTES;
const KEY_BYTES = 32;
const SCRYPT_MAXMEM = 64 * 1024 * 1024;
const BUFFER_BYTES = 1024 * 1024;
/** A bundle header is a few KB; anything larger is corruption, not a header. */
const MAX_HEADER_BYTES = 4 * 1024 * 1024;

export class SnapshotError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'SnapshotError';
  }
}

export type OpenSnapshotOptions = {
  /** The export directory (manifest.json plus the snapshot file). */
  exportDir: string;
  passphrase: string;
  /** Writable scratch directory for the decrypted bundle and its parts. */
  workDir: string;
  /** Injected clock for the TTL check. */
  now?: () => Date;
};

/** Reads and validates the export manifest. */
export function readManifest(exportDir: string): ExportManifest {
  const path = join(exportDir, 'manifest.json');
  if (!existsSync(path)) throw new SnapshotError('No manifest.json in ' + exportDir);
  let manifest: ExportManifest;
  try {
    manifest = JSON.parse(readFileSync(path, 'utf8')) as ExportManifest;
  } catch (error) {
    throw new SnapshotError('manifest.json is not JSON', { cause: error });
  }
  if (manifest.formatVersion !== SNAPSHOT_FORMAT_VERSION) {
    throw new SnapshotError(
      'Unsupported export manifest format ' +
        String(manifest.formatVersion) +
        '; this importer reads ' +
        SNAPSHOT_FORMAT_VERSION,
    );
  }
  if (!manifest.owner?.workspace || !Array.isArray(manifest.units) || !manifest.snapshot?.path) {
    throw new SnapshotError('manifest.json is missing owner, units or snapshot path');
  }
  if (manifest.snapshot.bundle.formatVersion !== BUNDLE_FORMAT_VERSION) {
    throw new SnapshotError(
      'Unsupported bundle format ' + String(manifest.snapshot.bundle.formatVersion),
    );
  }
  return manifest;
}

/** The AES-GCM authenticated context, rebuilt from the manifest fields. */
export function manifestAad(manifest: ExportManifest): string {
  return canonicalJson({
    formatVersion: manifest.formatVersion,
    owner: manifest.owner.workspace,
    ttlExpiresAt: manifest.ttl.expiresAt,
    contentChecksum: manifest.totals.checksum,
  });
}

async function writeChunk(out: ReturnType<typeof createWriteStream>, chunk: Buffer): Promise<void> {
  if (!out.write(chunk)) await once(out, 'drain');
}

async function finish(out: ReturnType<typeof createWriteStream>): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    out.end(() => resolve());
    out.on('error', reject);
  });
}

async function fileChecksum(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return 'sha256:' + hash.digest('hex');
}

/** Decrypts the snapshot to the work directory after verifying its binding. */
async function decrypt(manifest: ExportManifest, options: OpenSnapshotOptions): Promise<string> {
  const expiresAt = Date.parse(manifest.ttl.expiresAt);
  if (!Number.isFinite(expiresAt)) {
    throw new SnapshotError('Invalid snapshot TTL expiry: ' + manifest.ttl.expiresAt);
  }
  if ((options.now ?? (() => new Date()))().getTime() >= expiresAt) {
    throw new SnapshotError('The snapshot expired at ' + manifest.ttl.expiresAt);
  }
  const inputPath = join(options.exportDir, manifest.snapshot.path);
  const outputPath = join(options.workDir, 'bundle.jsonl');
  const header = Buffer.alloc(HEADER_BYTES);
  const tag = Buffer.alloc(SNAPSHOT_TAG_BYTES);
  const fd = openSync(inputPath, 'r');
  let size: number;
  try {
    size = fstatSync(fd).size;
    if (size < HEADER_BYTES + SNAPSHOT_TAG_BYTES)
      throw new SnapshotError('The snapshot is truncated');
    readSync(fd, header, 0, HEADER_BYTES, 0);
    readSync(fd, tag, 0, SNAPSHOT_TAG_BYTES, size - SNAPSHOT_TAG_BYTES);
  } finally {
    closeSync(fd);
  }
  if (header.subarray(0, Buffer.byteLength(SNAPSHOT_MAGIC)).toString('ascii') !== SNAPSHOT_MAGIC) {
    throw new SnapshotError('Not an Ostia snapshot');
  }
  if (header[Buffer.byteLength(SNAPSHOT_MAGIC)] !== SNAPSHOT_ENVELOPE_VERSION) {
    throw new SnapshotError('Unsupported snapshot envelope version');
  }
  const saltStart = Buffer.byteLength(SNAPSHOT_MAGIC) + 1;
  const salt = header.subarray(saltStart, saltStart + SNAPSHOT_SALT_BYTES);
  const iv = header.subarray(saltStart + SNAPSHOT_SALT_BYTES, HEADER_BYTES);
  const kdf = manifest.snapshot.cipher.kdf;
  if (kdf.name !== 'scrypt') throw new SnapshotError('Unsupported snapshot KDF: ' + kdf.name);
  if (
    !Number.isInteger(kdf.n) ||
    kdf.n < 2 ||
    kdf.n > 2 ** 20 ||
    (kdf.n & (kdf.n - 1)) !== 0 ||
    !Number.isInteger(kdf.r) ||
    kdf.r < 1 ||
    kdf.r > 32 ||
    !Number.isInteger(kdf.p) ||
    kdf.p < 1 ||
    kdf.p > 16
  ) {
    throw new SnapshotError('The manifest KDF parameters are out of range');
  }
  const key = scryptSync(options.passphrase, salt, KEY_BYTES, {
    N: kdf.n,
    r: kdf.r,
    p: kdf.p,
    maxmem: Math.max(SCRYPT_MAXMEM, 256 * kdf.n * kdf.r + 1024 * 1024),
  });
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(Buffer.from(manifestAad(manifest), 'utf8'));
  const temporary = outputPath + '.tmp';
  const out = createWriteStream(temporary, { mode: 0o600 });
  let failed = false;
  try {
    const end = size - SNAPSHOT_TAG_BYTES - 1;
    for await (const chunk of createReadStream(inputPath, { start: HEADER_BYTES, end })) {
      await writeChunk(out, decipher.update(chunk as Buffer));
    }
    decipher.setAuthTag(tag);
    await writeChunk(out, decipher.final());
  } catch (error) {
    failed = true;
    throw new SnapshotError(
      'The snapshot did not decrypt: wrong passphrase, owner, TTL or tampered bytes',
      { cause: error },
    );
  } finally {
    try {
      await finish(out);
    } finally {
      key.fill(0);
      if (failed) rmSync(temporary, { force: true });
    }
  }
  renameSync(temporary, outputPath);
  const checksum = await fileChecksum(outputPath);
  if (checksum !== manifest.snapshot.bundle.checksum) {
    rmSync(outputPath, { force: true });
    throw new SnapshotError(
      'The decrypted bundle checksum differs from the manifest: ' +
        checksum +
        ' != ' +
        manifest.snapshot.bundle.checksum,
    );
  }
  return outputPath;
}

/** Reads exactly the header line of the bundle without loading the whole file. */
function readBundleHeader(bundlePath: string): { header: BundleHeader; offset: number } {
  const fd = openSync(bundlePath, 'r');
  try {
    const chunks: Buffer[] = [];
    let total = 0;
    const buffer = Buffer.alloc(64 * 1024);
    for (;;) {
      const read = readSync(fd, buffer, 0, buffer.length, null);
      if (read === 0) throw new SnapshotError('The bundle has no header line');
      const newline = buffer.subarray(0, read).indexOf(0x0a);
      if (newline >= 0) {
        chunks.push(Buffer.from(buffer.subarray(0, newline)));
        total += newline;
        const header = JSON.parse(Buffer.concat(chunks).toString('utf8')) as BundleHeader;
        return { header, offset: total + 1 };
      }
      chunks.push(Buffer.from(buffer.subarray(0, read)));
      total += read;
      if (total > MAX_HEADER_BYTES) throw new SnapshotError('The bundle header is too large');
    }
  } finally {
    closeSync(fd);
  }
}

function compareManifestUnits(manifest: ExportManifest, header: BundleHeader): void {
  if (header.formatVersion !== BUNDLE_FORMAT_VERSION) {
    throw new SnapshotError('Unsupported bundle format version ' + String(header.formatVersion));
  }
  const fromHeader = new Map(header.units.map((unit) => [unit.id, unit]));
  const fromManifest = new Map(manifest.units.map((unit) => [unit.id, unit]));
  if (fromHeader.size !== fromManifest.size) {
    throw new SnapshotError('The bundle and the manifest list different unit counts');
  }
  const headerOrder = header.units.map((unit) => unit.id).join('\n');
  const manifestOrder = manifest.units.map((unit) => unit.id).join('\n');
  if (headerOrder !== manifestOrder) {
    throw new SnapshotError('The bundle and the manifest list units in a different order');
  }
  for (const [id, unit] of fromManifest) {
    const carried = fromHeader.get(id);
    if (!carried) throw new SnapshotError('The bundle is missing unit ' + id);
    for (const field of ['namespace', 'kind', 'source', 'records', 'bytes', 'checksum'] as const) {
      if (carried[field] !== unit[field]) {
        throw new SnapshotError('The bundle and the manifest disagree about ' + id + '.' + field);
      }
    }
  }
}

/** Splits the bundle into part files, verifying each partition's content hash. */
function splitBundle(
  bundlePath: string,
  headerOffset: number,
  manifest: ExportManifest,
  partsDir: string,
): { units: OpenedUnit[]; failures: PartitionFailure[] } {
  mkdirSync(partsDir, { recursive: true });
  const units: OpenedUnit[] = [];
  const failures: PartitionFailure[] = [];
  const ordered = manifest.units;
  const fd = openSync(bundlePath, 'r');
  const buffer = Buffer.alloc(BUFFER_BYTES);
  let offset = headerOffset;
  try {
    for (const [index, entry] of ordered.entries()) {
      const partPath = join(
        partsDir,
        String(index).padStart(3, '0') + '-' + entry.id.replace(/[^a-zA-Z0-9._-]/gu, '_'),
      );
      const hash = createHash('sha256');
      const out = openSync(partPath + '.tmp', 'w', 0o600);
      let remaining = entry.bytes;
      let bytes = 0;
      try {
        while (remaining > 0) {
          const read = readSync(fd, buffer, 0, Math.min(buffer.length, remaining), offset);
          if (read === 0) break;
          const chunk = buffer.subarray(0, read);
          hash.update(chunk);
          writeSync(out, chunk);
          offset += read;
          remaining -= read;
          bytes += read;
        }
      } finally {
        closeSync(out);
      }
      const actual = 'sha256:' + hash.digest('hex');
      if (remaining > 0) {
        rmSync(partPath + '.tmp', { force: true });
        failures.push({
          unit: entry.id,
          reason: 'partition-truncated',
          expectedChecksum: entry.checksum,
          actualChecksum: actual,
          detail: { expectedBytes: entry.bytes, actualBytes: bytes },
        });
        continue;
      }
      if (actual !== entry.checksum) {
        rmSync(partPath + '.tmp', { force: true });
        failures.push({
          unit: entry.id,
          reason: 'partition-checksum-mismatch',
          expectedChecksum: entry.checksum,
          actualChecksum: actual,
          detail: { bytes },
        });
        continue;
      }
      renameSync(partPath + '.tmp', partPath);
      units.push({ entry, path: partPath });
    }
    const leftover = fstatSync(fd).size - offset;
    if (leftover !== 0) {
      failures.push({
        unit: 'bundle',
        reason: 'bundle-trailing-bytes',
        detail: { bytes: leftover },
      });
    }
  } finally {
    closeSync(fd);
  }
  const verified = units.map(({ entry }) => entry);
  const totals = rollupChecksum(verified);
  if (units.length === ordered.length && totals !== manifest.totals.checksum) {
    throw new SnapshotError(
      'The verified units do not roll up to the manifest content checksum: ' +
        totals +
        ' != ' +
        manifest.totals.checksum,
    );
  }
  return { units, failures };
}

/**
 * Verifies and splits one export into readable partitions.
 *
 * Throws for a snapshot that is invalid as a whole (wrong key, expired,
 * manifest/bundle disagreement); a single partition that fails its own
 * checksum is reported in failures so it can be quarantined and the rest
 * imported.
 */
export async function openSnapshot(options: OpenSnapshotOptions): Promise<OpenedSnapshot> {
  mkdirSync(options.workDir, { recursive: true });
  try {
    const manifest = readManifest(options.exportDir);
    const bundlePath = await decrypt(manifest, options);
    const { header, offset } = readBundleHeader(bundlePath);
    compareManifestUnits(manifest, header);
    const { units, failures } = splitBundle(
      bundlePath,
      offset,
      manifest,
      join(options.workDir, 'parts'),
    );
    return {
      manifest,
      bundleChecksum: manifest.snapshot.bundle.checksum,
      units,
      failures,
      workDir: options.workDir,
    };
  } catch (error) {
    // A rejected snapshot must not leave decrypted state on disk: the bundle is
    // plaintext hosted state even when the manifest/bundle check refuses it.
    rmSync(join(options.workDir, 'bundle.jsonl'), { force: true });
    rmSync(join(options.workDir, 'bundle.jsonl.tmp'), { force: true });
    rmSync(join(options.workDir, 'parts'), { recursive: true, force: true });
    throw error;
  }
}

/** SHA-256 of one part file, for tests and checkpoint evidence. */
export async function partChecksum(path: string): Promise<string> {
  return await fileChecksum(path);
}

export function snapshotPassphrase(env: Record<string, string | undefined>): string | undefined {
  const value = env.OSTIA_EXPORT_KEY;
  return value === undefined || value === '' ? undefined : value;
}

export { sha256Hex };
