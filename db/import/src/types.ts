/** One exported table or local file, as the manifest records it. */
export type UnitEntry = {
  id: string;
  namespace: string;
  kind: 'table' | 'file';
  source: string;
  records: number;
  bytes: number;
  checksum: string;
  columns?: string[];
};

export type NamespaceSummary = {
  units: number;
  records: number;
  bytes: number;
  checksum: string;
};

/** The Wave 7.1 export manifest, read side. */
export type ExportManifest = {
  formatVersion: number;
  tool: { name: string; version: string };
  owner: { workspace: string };
  ttl: { seconds: number; expiresAt: string };
  run: { id: string; startedAt: string; completedAt: string; randomized: readonly string[] };
  source: {
    hostedD1: { schemaVersion: string; schemaChecksum: string; tables: number } | null;
    localStorage: { files: number; knownFilesMissing: string[] } | null;
  };
  namespaces: Record<string, NamespaceSummary>;
  units: UnitEntry[];
  totals: NamespaceSummary;
  snapshot: {
    path: string;
    bundle: { formatVersion: number; bytes: number; checksum: string };
    cipher: {
      algorithm: 'aes-256-gcm';
      kdf: { name: 'scrypt'; n: number; r: number; p: number; saltBytes: number };
      aad: string;
      salt: string;
      iv: string;
      tag: string;
      bytes: number;
      checksum: string;
    };
  };
};

/** The bundle header line: the units inside the plaintext stream, in order. */
export type BundleHeader = {
  formatVersion: number;
  tool: { name: string; version: string };
  units: Array<
    Pick<UnitEntry, 'id' | 'namespace' | 'kind' | 'source' | 'records' | 'bytes' | 'checksum'>
  >;
};

/** One partition that failed verification, kept for the quarantine record. */
export type PartitionFailure = {
  unit: string;
  reason: string;
  expectedChecksum?: string;
  actualChecksum?: string;
  detail?: Record<string, unknown>;
};

/** One verified partition on disk, ready to be mapped. */
export type OpenedUnit = {
  entry: UnitEntry;
  /** The verified part file; absent when the partition was quarantined. */
  path?: string;
};

export type OpenedSnapshot = {
  manifest: ExportManifest;
  bundleChecksum: string;
  units: OpenedUnit[];
  failures: PartitionFailure[];
  workDir: string;
};

/** A source record after parsing: one row or one file-derived value. */
export type SourceRecord = {
  /** The unit id, e.g. d1:credentials or local:credentials.json. */
  unit: string;
  /** Stable within the unit: the source primary key or a derived path. */
  key: string;
  /** SHA-256 of the canonical source value, used for conflict detection. */
  digest: string;
  value: unknown;
};

/** A typed write the target knows how to apply. */
export type TargetIntent =
  | {
      kind: 'account';
      provider: string;
      account: string;
      externalId: string;
      source: string;
      note: string | null;
      email: string | null;
    }
  | {
      kind: 'credential';
      provider: string;
      account: string;
      capability: string;
      field: string;
      /** The decrypted source value; never persisted outside the sealed row. */
      plaintext: string;
      fromKeyVersion: string;
    }
  | {
      kind: 'quota-counter';
      scope: string;
      metric: string;
      windowKey: string;
      unit: string;
      capacity: number;
      used: number;
      reason: string;
    }
  | {
      kind: 'quota-snapshot';
      scope: string;
      metric: string;
      windowKey: string;
      windowSpec: Record<string, unknown>;
      unit: string;
      capacity: number;
      used: number;
      observedAt: string;
      expiresAt: string;
      source: string;
      revision: string;
    }
  | { kind: 'preference'; name: string; value: unknown }
  | {
      kind: 'audit';
      actorKind: 'operator_user' | 'gateway_key' | 'mcp_oauth' | 'system';
      actorId: string;
      action: string;
      subject: string | null;
      metadata: Record<string, unknown>;
      createdAt?: string;
    }
  | {
      kind: 'gateway-key';
      keyHash: string;
      label: string;
      scopes: string[];
      createdAt: string;
      revokedAt: string;
    }
  | {
      kind: 'r2-key';
      account: string;
      accountId: string;
      bucket: string;
      jurisdiction: 'default' | 'eu' | 'us' | 'fedramp';
      permission: 'read' | 'read-write';
      label: string;
      expiresAt: string;
      accessKeyId: string;
      endpoint: string;
      createdAt: string;
      revokedAt: string | null;
      pendingToken: Record<string, unknown>;
    };

/** What the mapping decided about one source record. */
export type MappingAction =
  | {
      kind: 'apply';
      intents: TargetIntent[];
      disposition: 'kept' | 'mapped';
      targetKind: string;
      targetId: string;
      reason?: string;
    }
  | { kind: 'review'; reason: string; candidate: Record<string, unknown> }
  | { kind: 'reconnect'; reason: string; candidate: Record<string, unknown> }
  | { kind: 'drop'; reason: string };

/** The ledger outcome of one source record. */
export type RecordOutcome = {
  unit: string;
  key: string;
  digest: string;
  disposition: 'kept' | 'mapped' | 'dropped' | 'review' | 'reconnect' | 'quarantined';
  targetKind?: string;
  targetId?: string;
  reason?: string;
  /** False when an earlier run already recorded the same record. */
  applied: boolean;
};

export type ImportCounts = Record<RecordOutcome['disposition'], number> & { skipped: number };

export type ImportReport = {
  runId: string;
  workspaceId: string;
  snapshotChecksum: string;
  status: 'completed' | 'already-completed';
  units: { completed: number; resumed: number; quarantined: number };
  counts: ImportCounts;
  quarantine: PartitionFailure[];
};
