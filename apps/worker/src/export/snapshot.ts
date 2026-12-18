import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from 'node:crypto';
import { once } from 'node:events';
import {
  closeSync,
  createReadStream,
  createWriteStream,
  fstatSync,
  openSync,
  readSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { canonicalJson } from './format';

/**
 * The encrypted snapshot envelope.
 *
 * Layout (all integers big-endian by convention of the byte layout):
 *
 *   magic "OSTIAEXP" (8) | version (1) | salt (16) | iv (12) | ciphertext | tag (16)
 *
 * The key is scrypt(passphrase, salt) and the payload is AES-256-GCM with the
 * manifest's owner, TTL and content checksum as authenticated data. A snapshot
 * moved to another manifest, or edited, fails authentication instead of
 * decrypting.
 */
const MAGIC = Buffer.from('OSTIAEXP', 'ascii');
const ENVELOPE_VERSION = 1;
export const SNAPSHOT_SALT_BYTES = 16;
export const SNAPSHOT_IV_BYTES = 12;
export const SNAPSHOT_TAG_BYTES = 16;
const KEY_BYTES = 32;
/** 32 MiB of scrypt memory: costly per guess, fast enough for a CLI run. */
export const SNAPSHOT_KDF = {
  name: 'scrypt',
  n: 2 ** 15,
  r: 8,
  p: 1,
  saltBytes: SNAPSHOT_SALT_BYTES,
} as const;
const SCRYPT_MAXMEM = 64 * 1024 * 1024;
const HEADER_BYTES = MAGIC.length + 1 + SNAPSHOT_SALT_BYTES + SNAPSHOT_IV_BYTES;

export type SnapshotCipher = {
  salt: string;
  iv: string;
  tag: string;
  bytes: number;
  checksum: string;
};

/** The manifest fields the snapshot's authenticated context is built from. */
export type SnapshotBinding = {
  formatVersion: number;
  owner: string;
  ttlExpiresAt: string;
  contentChecksum: string;
};

/**
 * The canonical AES-GCM authenticated data for a snapshot binding.
 *
 * Decryption rebuilds this from the manifest instead of trusting the stored
 * `snapshot.cipher.aad` string, so a manifest whose owner, TTL or checksum was
 * edited fails authentication rather than being believed.
 */
export function snapshotAad(binding: SnapshotBinding): string {
  return canonicalJson({
    formatVersion: binding.formatVersion,
    owner: binding.owner,
    ttlExpiresAt: binding.ttlExpiresAt,
    contentChecksum: binding.contentChecksum,
  });
}

function deriveKey(passphrase: string, salt: Buffer): Buffer {
  return scryptSync(passphrase, salt, KEY_BYTES, {
    N: SNAPSHOT_KDF.n,
    r: SNAPSHOT_KDF.r,
    p: SNAPSHOT_KDF.p,
    maxmem: SCRYPT_MAXMEM,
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

/** Encrypts one bundle file; the bundle stays the only plaintext on disk. */
export async function encryptSnapshot(options: {
  inputPath: string;
  outputPath: string;
  passphrase: string;
  aad: string;
}): Promise<SnapshotCipher> {
  const salt = randomBytes(SNAPSHOT_SALT_BYTES);
  const iv = randomBytes(SNAPSHOT_IV_BYTES);
  const key = deriveKey(options.passphrase, salt);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(options.aad, 'utf8'));
  const out = createWriteStream(options.outputPath);
  let ciphertextBytes = 0;
  let tag: Buffer;
  try {
    await writeChunk(out, Buffer.concat([MAGIC, Buffer.from([ENVELOPE_VERSION]), salt, iv]));
    for await (const chunk of createReadStream(options.inputPath)) {
      const encrypted = cipher.update(chunk as Buffer);
      ciphertextBytes += encrypted.length;
      await writeChunk(out, encrypted);
    }
    const final = cipher.final();
    ciphertextBytes += final.length;
    await writeChunk(out, final);
    tag = cipher.getAuthTag();
    await writeChunk(out, tag);
  } finally {
    await finish(out);
    key.fill(0);
  }
  return {
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    bytes: HEADER_BYTES + ciphertextBytes + SNAPSHOT_TAG_BYTES,
    checksum: await fileChecksum(options.outputPath),
  };
}

/**
 * Decrypts one snapshot to a file.
 *
 * The authenticated context is rebuilt from the manifest binding, an expired
 * TTL is refused before anything is written, and the plaintext only appears at
 * outputPath after the GCM tag verifies: a wrong key, owner or TTL leaves no
 * unauthenticated plaintext behind.
 */
export async function decryptSnapshot(options: {
  inputPath: string;
  outputPath: string;
  passphrase: string;
  binding: SnapshotBinding;
  /** Injected clock for the TTL check. */
  now?: () => Date;
}): Promise<void> {
  const expiresAt = Date.parse(options.binding.ttlExpiresAt);
  if (!Number.isFinite(expiresAt)) {
    throw new Error('Invalid snapshot TTL expiry: ' + options.binding.ttlExpiresAt);
  }
  const now = (options.now ?? (() => new Date()))();
  if (now.getTime() >= expiresAt) {
    throw new Error('The snapshot expired at ' + options.binding.ttlExpiresAt);
  }
  const fd = openSync(options.inputPath, 'r');
  let size: number;
  const header = Buffer.alloc(HEADER_BYTES);
  const tag = Buffer.alloc(SNAPSHOT_TAG_BYTES);
  try {
    size = fstatSync(fd).size;
    if (size < HEADER_BYTES + SNAPSHOT_TAG_BYTES) throw new Error('The snapshot is truncated');
    readSync(fd, header, 0, HEADER_BYTES, 0);
    readSync(fd, tag, 0, SNAPSHOT_TAG_BYTES, size - SNAPSHOT_TAG_BYTES);
  } finally {
    closeSync(fd);
  }
  if (!header.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('Not an Ostia snapshot');
  if (header[MAGIC.length] !== ENVELOPE_VERSION) {
    throw new Error('Unsupported snapshot envelope version: ' + header[MAGIC.length]);
  }
  const salt = header.subarray(MAGIC.length + 1, MAGIC.length + 1 + SNAPSHOT_SALT_BYTES);
  const iv = header.subarray(MAGIC.length + 1 + SNAPSHOT_SALT_BYTES, HEADER_BYTES);
  const key = deriveKey(options.passphrase, salt);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(Buffer.from(snapshotAad(options.binding), 'utf8'));
  const temporary = options.outputPath + '.tmp';
  const out = createWriteStream(temporary);
  let failed = false;
  try {
    const end = size - SNAPSHOT_TAG_BYTES - 1;
    for await (const chunk of createReadStream(options.inputPath, { start: HEADER_BYTES, end })) {
      await writeChunk(out, decipher.update(chunk as Buffer));
    }
    decipher.setAuthTag(tag);
    await writeChunk(out, decipher.final());
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    try {
      await finish(out);
    } finally {
      key.fill(0);
      if (failed) rmSync(temporary, { force: true });
    }
  }
  renameSync(temporary, options.outputPath);
}

async function fileChecksum(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return 'sha256:' + hash.digest('hex');
}
