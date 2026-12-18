import type { BUNDLE_FORMAT_VERSION, EXPORT_FORMAT_VERSION } from './format';

export type UnitKind = 'table' | 'file';

/** One exported table or local file, with the evidence a manifest needs. */
export type UnitEntry = {
  /** Stable id: d1:<table> or local:<relative path>. */
  id: string;
  namespace: string;
  kind: UnitKind;
  /** The table name or local relative path. */
  source: string;
  /** Rows for a table, 1 for a file. */
  records: number;
  bytes: number;
  /** SHA-256 of the part file's bytes. */
  checksum: string;
  columns?: string[];
};

export type NamespaceSummary = {
  units: number;
  records: number;
  bytes: number;
  checksum: string;
};

export type Manifest = {
  formatVersion: typeof EXPORT_FORMAT_VERSION;
  tool: { name: string; version: string };
  owner: { workspace: string };
  ttl: { seconds: number; expiresAt: string };
  run: {
    id: string;
    startedAt: string;
    completedAt: string;
    /** Fields that differ between runs over the same data, on purpose. */
    randomized: readonly string[];
  };
  source: {
    hostedD1: { schemaVersion: string; schemaChecksum: string; tables: number } | null;
    localStorage: { files: number; knownFilesMissing: string[] } | null;
  };
  namespaces: Record<string, NamespaceSummary>;
  units: UnitEntry[];
  totals: NamespaceSummary;
  snapshot: {
    /** Relative to the export directory. */
    path: string;
    bundle: { formatVersion: typeof BUNDLE_FORMAT_VERSION; bytes: number; checksum: string };
    cipher: {
      algorithm: 'aes-256-gcm';
      kdf: { name: 'scrypt'; n: number; r: number; p: number; saltBytes: number };
      /** The authenticated context bound into the ciphertext. */
      aad: string;
      salt: string;
      iv: string;
      tag: string;
      bytes: number;
      checksum: string;
    };
  };
};

/** Written after every unit, so an interrupted export resumes instead of restarting. */
export type Checkpoint = {
  formatVersion: typeof EXPORT_FORMAT_VERSION;
  toolVersion: string;
  sourceFingerprint: string;
  owner: string;
  ttlSeconds: number;
  startedAt: string;
  updatedAt: string;
  /** Units already written, with the evidence to skip them on resume. */
  completed: Record<string, UnitEntry>;
};
