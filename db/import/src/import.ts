import { rmSync } from 'node:fs';
import type { Keyring } from '@ostia/credentials';
import { walkCredentialsDocument } from './credentials-document';
import { asRecord, canonicalJson, deterministicUuid, sha256Hex } from './format';
import {
  bindLocalAccount,
  bindProviderAccount,
  createIdentityMap,
  type IdentityMap,
} from './identity';
import { decodeHubCredentialsDocument, hubMasterKey, hubStateKey } from './legacy';
import {
  buildQuotaLimits,
  mapLocalFile,
  mapRecord,
  redactLegacy,
  type CredentialPolicy,
  type MappingContext,
} from './mapping';
import { openSnapshot } from './snapshot';
import { readLocalFile, readTableRows, sourceKeyOf } from './source';
import {
  ImportTarget,
  PostgresImportDatabase,
  TargetConflictError,
  type ImportDatabase,
  type Queryable,
} from './target';
import type {
  ImportCounts,
  ImportReport,
  MappingAction,
  OpenedSnapshot,
  OpenedUnit,
  RecordOutcome,
  SourceRecord,
} from './types';

/**
 * Runs the Wave 7.2 import of one Wave 7.1 export into one target Workspace.
 *
 * The importer is resumable and idempotent: the snapshot is verified partition
 * by partition first, the target Workspace is created once, and every source
 * record's outcome is recorded in import_ledger so a retry or a second run
 * cannot duplicate it. Anything the mapping cannot decide goes to the review
 * queue; anything whose bytes do not verify goes to quarantine.
 */

export type ImportOptions = {
  /** The Wave 7.1 export directory. */
  exportDir: string;
  databaseUrl: string;
  /** The target Workspace slug; created when it does not exist. */
  workspaceSlug: string;
  workspaceName?: string;
  /** An existing Workspace id to reuse; it must match the slug. */
  workspaceId?: string;
  /** When set, a subdomain host row is created for the Workspace. */
  baseDomain?: string;
  /** An existing user who becomes the Workspace owner; no membership otherwise. */
  ownerUserId?: string;
  /** Scratch directory for the decrypted bundle. */
  workDir: string;
  keepWorkDir?: boolean;
  /** What to do with Credentials the mapping can place (default import). */
  credentialPolicy?: CredentialPolicy;
  /** The snapshot passphrase (OSTIA_EXPORT_KEY). */
  passphrase: string;
  /** The keyring imported Credentials are sealed under. */
  keyring: Keyring;
  env?: Record<string, string | undefined>;
  now?: () => Date;
  maxAttempts?: number;
  /** Called before each record is applied; a test injects failures here. */
  beforeRecord?: (record: SourceRecord, attempt: number) => void;
  /** Called after each record settles; a throw interrupts the run for a resume test. */
  onRecord?: (record: SourceRecord, index: number) => void | Promise<void>;
  log?: (event: Record<string, unknown>) => void;
};

export type ImportOutcome = ImportReport & {
  alreadyCompleted: boolean;
};

type RunRow = {
  id: string;
  status: 'running' | 'completed' | 'failed';
  checkpoint: { completed?: Record<string, { checksum: string; quarantine?: string }> } | null;
};

type Counts = ImportCounts;

function emptyCounts(): Counts {
  return { kept: 0, mapped: 0, dropped: 0, review: 0, reconnect: 0, quarantined: 0, skipped: 0 };
}

/** Errors the database may raise that another attempt can succeed past. */
const TRANSIENT_CODES = new Set(['40001', '40P01', '08000', '08003', '08006', '57P01', '57P02']);

function isTransient(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && TRANSIENT_CODES.has(code);
}

function digestOf(value: unknown): string {
  return sha256Hex(canonicalJson(value));
}

/** Creates (or finds) the target Workspace. The slug is the idempotency key. */
export async function ensureWorkspace(
  db: ImportDatabase,
  options: Pick<
    ImportOptions,
    'workspaceSlug' | 'workspaceName' | 'workspaceId' | 'baseDomain' | 'ownerUserId'
  >,
): Promise<{ id: string; host: string | null }> {
  const slug = options.workspaceSlug;
  let rows = await db.query<{ id: string }>('SELECT id FROM workspaces WHERE slug = $1', [slug]);
  if (!rows[0]) {
    const id = options.workspaceId ?? deterministicUuid('import-workspace', slug);
    await db.query(
      'INSERT INTO workspaces (id, slug, name) VALUES ($1, $2, $3) ON CONFLICT (slug) DO NOTHING',
      [id, slug, options.workspaceName ?? slug],
    );
    rows = await db.query<{ id: string }>('SELECT id FROM workspaces WHERE slug = $1', [slug]);
  }
  const id = rows[0]?.id;
  if (!id) throw new Error('The target Workspace could not be created: ' + slug);
  if (options.workspaceId && options.workspaceId !== id) {
    throw new Error('Workspace ' + slug + ' has id ' + id + ', not ' + options.workspaceId);
  }
  let host: string | null = null;
  if (options.baseDomain) {
    host = slug + '.' + options.baseDomain;
    await db.query(
      `INSERT INTO workspace_domains (host, workspace_id, kind) VALUES ($1, $2, 'subdomain')
       ON CONFLICT (host) DO NOTHING`,
      [host, id],
    );
    const domain = await db.query<{ workspace_id: string }>(
      'SELECT workspace_id FROM workspace_domains WHERE host = $1',
      [host],
    );
    if (domain[0]?.workspace_id !== id) {
      throw new Error('Host ' + host + ' already belongs to another Workspace');
    }
  }
  if (options.ownerUserId) {
    await db.query(
      `INSERT INTO workspace_memberships (workspace_id, user_id, role) VALUES ($1, $2, 'owner')
       ON CONFLICT (workspace_id, user_id) DO NOTHING`,
      [id, options.ownerUserId],
    );
  }
  return { id, host };
}

/** Opens or creates the import run for this (Workspace, snapshot checksum). */
async function openRun(
  db: ImportDatabase,
  workspaceId: string,
  snapshot: OpenedSnapshot,
): Promise<RunRow> {
  return await db.withWorkspace(workspaceId, async (tx) => {
    await tx.query(
      `INSERT INTO import_runs
         (id, workspace_id, snapshot_checksum, owner, format_version, manifest)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb)
       ON CONFLICT (workspace_id, snapshot_checksum) DO NOTHING`,
      [
        deterministicUuid('import-run', workspaceId, snapshot.manifest.totals.checksum),
        workspaceId,
        snapshot.manifest.totals.checksum,
        snapshot.manifest.owner.workspace,
        snapshot.manifest.formatVersion,
        snapshot.manifest,
      ],
    );
    const rows = await tx.query<RunRow>(
      `SELECT id, status, checkpoint FROM import_runs
        WHERE workspace_id = $1 AND snapshot_checksum = $2`,
      [workspaceId, snapshot.manifest.totals.checksum],
    );
    return rows[0]!;
  });
}

async function saveCheckpoint(
  db: ImportDatabase,
  workspaceId: string,
  runId: string,
  completed: Record<string, { checksum: string; quarantine?: string }>,
): Promise<void> {
  await db.withWorkspace(workspaceId, async (tx) => {
    await tx.query(
      'UPDATE import_runs SET checkpoint = $2::jsonb, updated_at = now() WHERE id = $1',
      [runId, { completed }],
    );
  });
}

async function finishRun(
  db: ImportDatabase,
  workspaceId: string,
  runId: string,
  status: 'completed' | 'failed',
): Promise<void> {
  await db.withWorkspace(workspaceId, async (tx) => {
    await tx.query(
      `UPDATE import_runs
          SET status = $2, updated_at = now(),
              completed_at = CASE WHEN $2 = 'completed' THEN now() ELSE completed_at END
        WHERE id = $1`,
      [runId, status],
    );
  });
}

type RecordResult = {
  disposition: RecordOutcome['disposition'] | 'skipped';
};

/**
 * Applies one mapping action inside one tenant transaction.
 *
 * The ledger check and the target write share the transaction, so either both
 * happen or neither does: a crash leaves no target row without its ledger
 * entry, and a retry finds the ledger and skips.
 */
async function applyAction(
  db: ImportDatabase,
  options: ImportOptions,
  workspaceId: string,
  record: SourceRecord,
  action: MappingAction,
): Promise<RecordResult> {
  return await db.withWorkspace(workspaceId, async (tx) => {
    const existing = await tx.query<{ content_digest: string }>(
      `SELECT content_digest FROM import_ledger
        WHERE workspace_id = $1 AND source_unit = $2 AND source_key = $3`,
      [workspaceId, record.unit, record.key],
    );
    if (existing[0]) {
      if (existing[0].content_digest === record.digest) return { disposition: 'skipped' };
      await quarantine(tx, workspaceId, record.unit, record.key, 'source-changed', {
        expectedChecksum: existing[0].content_digest,
        actualChecksum: record.digest,
      });
      return { disposition: 'quarantined' };
    }
    const target = new ImportTarget(tx, options.keyring, workspaceId);
    const source = { unit: record.unit, key: record.key, digest: record.digest };
    switch (action.kind) {
      case 'apply': {
        let applied: { kind: string; id: string } | undefined;
        for (const intent of action.intents) {
          applied = await target.apply(intent, source);
        }
        await ledger(tx, workspaceId, record, action.disposition, {
          targetKind: action.targetKind ?? applied?.kind,
          targetId: action.targetId ?? applied?.id,
          reason: action.reason,
        });
        return { disposition: action.disposition };
      }
      case 'review': {
        await review(tx, workspaceId, record, action.reason, action.candidate);
        await ledger(tx, workspaceId, record, 'review', { reason: action.reason });
        return { disposition: 'review' };
      }
      case 'reconnect': {
        await review(tx, workspaceId, record, action.reason, action.candidate);
        await ledger(tx, workspaceId, record, 'reconnect', { reason: action.reason });
        return { disposition: 'reconnect' };
      }
      case 'drop': {
        await ledger(tx, workspaceId, record, 'dropped', { reason: action.reason });
        return { disposition: 'dropped' };
      }
    }
  });
}

async function ledger(
  db: Queryable,
  workspaceId: string,
  record: SourceRecord,
  disposition: RecordOutcome['disposition'],
  extra: { targetKind?: string; targetId?: string; reason?: string },
): Promise<void> {
  await db.query(
    `INSERT INTO import_ledger
       (workspace_id, source_unit, source_key, content_digest, disposition, target_kind, target_id, reason)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT DO NOTHING`,
    [
      workspaceId,
      record.unit,
      record.key,
      record.digest,
      disposition,
      extra.targetKind ?? null,
      extra.targetId ?? null,
      extra.reason ?? null,
    ],
  );
}

async function review(
  db: Queryable,
  workspaceId: string,
  record: SourceRecord,
  reason: string,
  candidate: Record<string, unknown>,
): Promise<void> {
  await db.query(
    `INSERT INTO import_review_queue
       (id, workspace_id, source_unit, source_key, reason, candidate)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)
     ON CONFLICT (workspace_id, source_unit, source_key, reason) DO NOTHING`,
    [
      deterministicUuid('import-review', workspaceId, record.unit, record.key, reason),
      workspaceId,
      record.unit,
      record.key,
      reason,
      candidate,
    ],
  );
}

async function quarantine(
  db: Queryable,
  workspaceId: string,
  unit: string,
  key: string,
  reason: string,
  detail: { expectedChecksum?: string; actualChecksum?: string; detail?: Record<string, unknown> },
): Promise<void> {
  await db.query(
    `INSERT INTO import_quarantine
       (id, workspace_id, source_unit, source_key, reason, expected_checksum, actual_checksum, detail)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
     ON CONFLICT (workspace_id, source_unit, source_key, reason) DO NOTHING`,
    [
      deterministicUuid('import-quarantine', workspaceId, unit, key, reason),
      workspaceId,
      unit,
      key,
      reason,
      detail.expectedChecksum ?? null,
      detail.actualChecksum ?? null,
      detail.detail ?? {},
    ],
  );
}

/** Records an outcome that could not be applied, with the same ledger guarantee. */
async function rejectRecord(
  db: ImportDatabase,
  workspaceId: string,
  record: SourceRecord,
  disposition: 'review' | 'quarantined',
  reason: string,
  detail: Record<string, unknown>,
): Promise<RecordResult> {
  return await db.withWorkspace(workspaceId, async (tx) => {
    const existing = await tx.query<{ content_digest: string }>(
      `SELECT content_digest FROM import_ledger
        WHERE workspace_id = $1 AND source_unit = $2 AND source_key = $3`,
      [workspaceId, record.unit, record.key],
    );
    if (existing[0]) {
      if (existing[0].content_digest === record.digest) return { disposition: 'skipped' };
      await quarantine(tx, workspaceId, record.unit, record.key, 'source-changed', {
        expectedChecksum: existing[0].content_digest,
        actualChecksum: record.digest,
      });
      return { disposition: 'quarantined' };
    }
    if (disposition === 'review') {
      await review(tx, workspaceId, record, reason, detail);
      await ledger(tx, workspaceId, record, 'review', { reason });
    } else {
      await quarantine(tx, workspaceId, record.unit, record.key, reason, {
        detail,
      });
      await ledger(tx, workspaceId, record, 'quarantined', { reason });
    }
    return { disposition };
  });
}

/** One source record: map, apply, retry transient failures, record the outcome. */
async function ingest(
  db: ImportDatabase,
  options: ImportOptions,
  workspaceId: string,
  record: SourceRecord,
  context: MappingContext,
  counts: Counts,
): Promise<void> {
  let actions: MappingAction[];
  try {
    actions = mapRecord(record, context);
  } catch (error) {
    counts.quarantined += 1;
    await rejectRecord(db, workspaceId, record, 'quarantined', 'mapping-error', {
      error: error instanceof Error ? error.name : 'unknown',
    });
    return;
  }
  for (const action of actions) {
    const attempts = options.maxAttempts ?? 3;
    for (let attempt = 1; ; attempt += 1) {
      try {
        options.beforeRecord?.(record, attempt);
        const result = await applyAction(db, options, workspaceId, record, action);
        counts[result.disposition] += 1;
        return;
      } catch (error) {
        if (error instanceof TargetConflictError) {
          counts.review += 1;
          await rejectRecord(db, workspaceId, record, 'review', 'target-conflict', {
            message: error.message,
          });
          return;
        }
        if (isTransient(error) && attempt < attempts) continue;
        counts.quarantined += 1;
        await rejectRecord(db, workspaceId, record, 'quarantined', 'apply-failed', {
          error: error instanceof Error ? error.name : 'unknown',
          message: error instanceof Error ? error.message.slice(0, 300) : 'unknown',
        });
        return;
      }
    }
  }
}

type Prepared = {
  credentialsDocument?: Record<string, unknown>;
  credentialsDocumentEncoding?: 'plaintext' | 'secret-document';
  /** Why the local Credentials document could not be decoded, when it could not. */
  credentialsDocumentError?: { reason: string; detail: Record<string, unknown> };
  identities: IdentityMap;
  quotaLimits: Map<string, number | null>;
};

/** Decodes the local Credentials document once, for both identity and mapping. */
function prepare(
  snapshot: OpenedSnapshot,
  options: ImportOptions,
): {
  prepared: Prepared;
  failures: { unit: string; reason: string; detail: Record<string, unknown> }[];
} {
  const identities = createIdentityMap();
  const failures: { unit: string; reason: string; detail: Record<string, unknown> }[] = [];
  const env = options.env ?? ({} as Record<string, string | undefined>);
  const find = (id: string) => snapshot.units.find((unit) => unit.entry.id === id);
  const accounts = find('d1:provider_accounts');
  if (accounts?.path) {
    for (const row of readTableRows(accounts.path)) bindProviderAccount(identities, row);
  }
  let document: Record<string, unknown> | undefined;
  let encoding: Prepared['credentialsDocumentEncoding'];
  let documentError: Prepared['credentialsDocumentError'];
  const local = find('local:credentials.json');
  if (local?.path) {
    try {
      const raw = readLocalFile(local.path).toString('utf8');
      encoding =
        raw.trimStart().startsWith('{') && raw.includes('"enc"') ? 'secret-document' : 'plaintext';
      const decoded = decodeHubCredentialsDocument(raw, hubMasterKey(env));
      document = asRecord(decoded, 'credentials');
      for (const entry of walkCredentialsDocument(document)) {
        if (entry.kind !== 'account') continue;
        // An explicit __meta.id is authoritative. Without one, keep an
        // existing binding (the D1 account may already name this label) and
        // only fall back to Hub's synthetic label identity for a new Account.
        const externalId =
          entry.externalId ??
          (identities.byLabel.has(entry.provider + ':' + entry.account)
            ? undefined
            : 'label:' + entry.account);
        if (externalId !== undefined) {
          bindLocalAccount(identities, entry.provider, entry.account, externalId);
        }
      }
    } catch (error) {
      // Not a byte failure: the partition verified, the document just cannot be
      // read with the supplied key. Its Credentials need reconnecting, so the
      // file is mapped to reconnect rather than quarantined.
      documentError = {
        reason: 'credentials-document-undecryptable',
        detail: { error: error instanceof Error ? error.name : 'unknown' },
      };
      document = undefined;
    }
  }
  const baseline = find('d1:quota_limit_baseline');
  return {
    prepared: {
      ...(document === undefined ? {} : { credentialsDocument: document }),
      ...(encoding === undefined ? {} : { credentialsDocumentEncoding: encoding }),
      ...(documentError === undefined ? {} : { credentialsDocumentError: documentError }),
      identities,
      quotaLimits: baseline?.path ? buildQuotaLimits(readTableRows(baseline.path)) : new Map(),
    },
    failures,
  };
}

function rowRecords(unit: OpenedUnit): SourceRecord[] {
  if (!unit.path) return [];
  const table = unit.entry.source;
  const records: SourceRecord[] = [];
  for (const [index, row] of readTableRows(unit.path).entries()) {
    let key: string;
    try {
      key = sourceKeyOf(table, row);
    } catch {
      key = 'row:' + index;
    }
    records.push({ unit: unit.entry.id, key, digest: digestOf(row), value: row });
  }
  return records;
}

function localCredentialRecords(
  unit: OpenedUnit,
  document: Record<string, unknown>,
  encoding: 'plaintext' | 'secret-document',
): SourceRecord[] {
  const raw = unit.path ? readLocalFile(unit.path) : Buffer.alloc(0);
  const fileDigest = sha256Hex(raw);
  const records: SourceRecord[] = [];
  for (const entry of walkCredentialsDocument(document)) {
    if (entry.kind === 'account') {
      const key = '#' + entry.provider + '/' + entry.account + '/__account';
      records.push({
        unit: unit.entry.id,
        key,
        digest: sha256Hex(fileDigest + '|' + key),
        value: { ...entry, encoding },
      });
    } else {
      const key =
        '#' + entry.provider + '/' + entry.account + '/' + entry.capability + '/' + entry.field;
      records.push({
        unit: unit.entry.id,
        key,
        digest: sha256Hex(fileDigest + '|' + key),
        value: { ...entry, encoding },
      });
    }
  }
  return records;
}

/** Maps one expanded local Credentials record. */
function mapLocalCredential(record: SourceRecord, context: MappingContext): MappingAction {
  const value = record.value as Record<string, unknown>;
  const provider = String(value.provider ?? '');
  const account = String(value.account ?? '');
  const candidate = {
    provider,
    account,
    capability: value.capability ?? null,
    field: value.field ?? null,
    legacy: value.legacy === true,
    sourceDigest: record.digest,
  };
  if (account === 'default' || value.legacy === true) {
    return { kind: 'review', reason: 'legacy-default-account', candidate };
  }
  const resolved = context.identities.resolve(provider, account);
  if (!resolved) return { kind: 'review', reason: 'missing-parent-account', candidate };
  if ('conflict' in resolved) {
    return { kind: 'review', reason: 'account-identity-conflict', candidate };
  }
  if (value.kind === 'account') {
    // An explicit __meta.id is authoritative; without one, keep the binding
    // the D1 account already established for this label.
    const externalId =
      typeof value.externalId === 'string'
        ? value.externalId
        : (context.identities.byLabel.get(provider + ':' + account) ?? 'label:' + account);
    return {
      kind: 'apply',
      disposition: 'mapped',
      targetKind: 'account',
      targetId: provider + '/' + account,
      intents: [
        {
          kind: 'account',
          provider,
          account,
          externalId,
          source: 'hub-local-storage',
          note: typeof value.note === 'string' ? value.note : null,
          email: typeof value.email === 'string' ? value.email : null,
        },
      ],
    };
  }
  if (context.options.credentials === 'reconnect') {
    return { kind: 'reconnect', reason: 'credential-policy-reconnect', candidate };
  }
  const plaintext = String(value.value ?? '');
  if (plaintext === '') return { kind: 'reconnect', reason: 'credential-empty', candidate };
  return {
    kind: 'apply',
    disposition: 'mapped',
    targetKind: 'credential',
    targetId:
      provider +
      '/' +
      account +
      '/' +
      String(value.capability ?? '') +
      '/' +
      String(value.field ?? ''),
    reason: 'from hub local Credentials document',
    intents: [
      {
        kind: 'credential',
        provider,
        account,
        capability: String(value.capability ?? ''),
        field: String(value.field ?? ''),
        plaintext,
        fromKeyVersion:
          value.encoding === 'secret-document' ? 'hub-secret-document-v2' : 'hub-plaintext',
      },
    ],
  };
}

/**
 * Imports one export directory.
 *
 * Verification happens before any write: a snapshot that does not authenticate
 * throws, and a single bad partition is quarantined. A run that finds its
 * (Workspace, snapshot checksum) already completed answers
 * `already-completed` without touching a row.
 */
export async function runImport(options: ImportOptions): Promise<ImportOutcome> {
  const log = options.log ?? (() => {});
  const now = options.now ?? (() => new Date());
  const env = options.env ?? ({} as Record<string, string | undefined>);
  if (options.passphrase.length < 16) throw new Error('The snapshot passphrase is too short');
  const snapshot = await openSnapshot({
    exportDir: options.exportDir,
    passphrase: options.passphrase,
    workDir: options.workDir,
    now,
  });
  const db = new PostgresImportDatabase(options.databaseUrl);
  const counts = emptyCounts();
  try {
    const workspace = await ensureWorkspace(db, options);
    log({ event: 'import.workspace', workspaceId: workspace.id, host: workspace.host });
    const run = await openRun(db, workspace.id, snapshot);
    if (run.status === 'completed') {
      return {
        runId: run.id,
        workspaceId: workspace.id,
        snapshotChecksum: snapshot.manifest.totals.checksum,
        status: 'already-completed',
        alreadyCompleted: true,
        units: { completed: 0, resumed: 0, quarantined: 0 },
        counts,
        quarantine: [],
      };
    }
    const { prepared, failures } = prepare(snapshot, options);
    const context: MappingContext = {
      options: {
        workspaceId: workspace.id,
        credentials: options.credentialPolicy ?? 'import',
        ...(hubStateKey(env) === undefined ? {} : { hubStateKey: hubStateKey(env) }),
        now,
      },
      identities: prepared.identities,
      quotaLimits: prepared.quotaLimits,
    };
    const completed: Record<string, { checksum: string; quarantine?: string }> =
      run.checkpoint?.completed ?? {};
    let resumed = 0;
    let processed = 0;
    let quarantinedUnits = 0;
    let recordIndex = 0;

    for (const failure of snapshot.failures) {
      await db.withWorkspace(workspace.id, async (tx) => {
        await quarantine(tx, workspace.id, failure.unit, '', failure.reason, {
          expectedChecksum: failure.expectedChecksum,
          actualChecksum: failure.actualChecksum,
          detail: failure.detail,
        });
      });
      completed[failure.unit] = { checksum: '', quarantine: failure.reason };
      quarantinedUnits += 1;
    }
    for (const failure of failures) {
      await db.withWorkspace(workspace.id, async (tx) => {
        await quarantine(tx, workspace.id, failure.unit, '', failure.reason, {
          detail: failure.detail,
        });
      });
      completed[failure.unit] = { checksum: '', quarantine: failure.reason };
      quarantinedUnits += 1;
    }
    if (snapshot.failures.length > 0 || failures.length > 0) {
      await saveCheckpoint(db, workspace.id, run.id, completed);
    }

    for (const unit of snapshot.units) {
      const previous = completed[unit.entry.id];
      if (previous && previous.checksum === unit.entry.checksum) {
        resumed += 1;
        continue;
      }
      const records =
        unit.entry.id === 'local:credentials.json' && prepared.credentialsDocument
          ? localCredentialRecords(
              unit,
              prepared.credentialsDocument,
              prepared.credentialsDocumentEncoding ?? 'plaintext',
            )
          : unit.entry.kind === 'table'
            ? rowRecords(unit)
            : unit.path
              ? [
                  {
                    unit: unit.entry.id,
                    key: 'file',
                    digest: sha256Hex(readLocalFile(unit.path)),
                    value: readLocalFile(unit.path),
                  },
                ]
              : [];
      let unitQuarantine: string | undefined;
      for (const record of records) {
        try {
          if (record.unit === 'local:credentials.json' && prepared.credentialsDocument) {
            await ingestAction(
              db,
              options,
              workspace.id,
              record,
              mapLocalCredential(record, context),
              counts,
            );
          } else if (unit.entry.kind === 'file') {
            const documentError =
              unit.entry.id === 'local:credentials.json'
                ? prepared.credentialsDocumentError
                : undefined;
            const action =
              documentError === undefined
                ? mapLocalFile(unit.entry.source, record.value as Buffer, record.digest)[0]!
                : {
                    kind: 'reconnect' as const,
                    reason: documentError.reason,
                    candidate: redactLegacy({
                      file: unit.entry.source,
                      ...documentError.detail,
                    }) as Record<string, unknown>,
                  };
            await ingestAction(db, options, workspace.id, record, action, counts);
          } else {
            await ingest(db, options, workspace.id, record, context, counts);
          }
        } catch (error) {
          unitQuarantine = 'unit-interrupted';
          throw error;
        }
        await options.onRecord?.(record, recordIndex);
        recordIndex += 1;
      }
      completed[unit.entry.id] = {
        checksum: unit.entry.checksum,
        ...(unitQuarantine === undefined ? {} : { quarantine: unitQuarantine }),
      };
      await saveCheckpoint(db, workspace.id, run.id, completed);
      processed += 1;
      log({ event: 'import.unit', id: unit.entry.id, records: records.length });
    }
    await finishRun(db, workspace.id, run.id, 'completed');
    return {
      runId: run.id,
      workspaceId: workspace.id,
      snapshotChecksum: snapshot.manifest.totals.checksum,
      status: 'completed',
      alreadyCompleted: false,
      units: { completed: processed, resumed, quarantined: quarantinedUnits },
      counts,
      quarantine: [
        ...snapshot.failures,
        ...failures.map((failure) => ({
          unit: failure.unit,
          reason: failure.reason,
          detail: failure.detail,
        })),
      ],
    };
  } finally {
    await db.close();
    if (!options.keepWorkDir) rmSync(options.workDir, { recursive: true, force: true });
  }
}

/** Same guarantees as ingest, for an action decided outside mapRecord. */
async function ingestAction(
  db: ImportDatabase,
  options: ImportOptions,
  workspaceId: string,
  record: SourceRecord,
  action: MappingAction,
  counts: Counts,
): Promise<void> {
  const attempts = options.maxAttempts ?? 3;
  for (let attempt = 1; ; attempt += 1) {
    try {
      options.beforeRecord?.(record, attempt);
      const result = await applyAction(db, options, workspaceId, record, action);
      counts[result.disposition] += 1;
      return;
    } catch (error) {
      if (error instanceof TargetConflictError) {
        counts.review += 1;
        await rejectRecord(db, workspaceId, record, 'review', 'target-conflict', {
          message: error.message,
        });
        return;
      }
      if (isTransient(error) && attempt < attempts) continue;
      counts.quarantined += 1;
      await rejectRecord(db, workspaceId, record, 'quarantined', 'apply-failed', {
        error: error instanceof Error ? error.name : 'unknown',
        message: error instanceof Error ? error.message.slice(0, 300) : 'unknown',
      });
      return;
    }
  }
}
