import { decryptHostedField } from './legacy';
import { parseIso, truncate } from './format';
import type { IdentityMap } from './identity';
import type { MappingAction, SourceRecord } from './types';

/** What to do with a source Credential that cannot be proven usable. */
export type CredentialPolicy = 'import' | 'reconnect';

export type MappingOptions = {
  workspaceId: string;
  credentials: CredentialPolicy;
  /** Hub's hosted-state field key (base64url), when the operator supplied it. */
  hubStateKey?: string;
  now: () => Date;
};

export type MappingContext = {
  options: MappingOptions;
  identities: IdentityMap;
  /** `provider:capability:account` -> Hub limit, when the baseline named one. */
  quotaLimits: Map<string, number | null>;
};

/** A measured window Hub did not describe; one day keeps imported evidence fresh only briefly. */
export const IMPORTED_OBSERVATION_TTL_MS = 24 * 60 * 60 * 1000;

const SECRET_KEY =
  /value|secret|token|password|passphrase|credential|ciphertext|wrapped|nonce|auth.?tag|authorization|cookie|bearer|signature|hmac|(?:api|access|private|signing|encryption|master|session)[-_]?key/iu;

/** Redacts a legacy value before it can reach audit or the review queue. */
export function redactLegacy(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[TRUNCATED]';
  if (value === null || typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const looksSecret = value.length > 60 && /^[A-Za-z0-9+/=_.:-]{40,}$/u.test(value);
    return looksSecret ? '[REDACTED]' : truncate(value);
  }
  if (Array.isArray(value)) return value.map((entry) => redactLegacy(entry, depth + 1));
  if (typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, entry]) => [
        key,
        SECRET_KEY.test(key) ? '[REDACTED]' : redactLegacy(entry, depth + 1),
      ]),
    );
  }
  return '[UNSUPPORTED]';
}

function review(reason: string, candidate: Record<string, unknown>): MappingAction {
  return { kind: 'review', reason, candidate: redactLegacy(candidate) as Record<string, unknown> };
}

function reconnect(reason: string, candidate: Record<string, unknown>): MappingAction {
  return {
    kind: 'reconnect',
    reason,
    candidate: redactLegacy(candidate) as Record<string, unknown>,
  };
}

function drop(reason: string): MappingAction {
  return { kind: 'drop', reason };
}

function audit(
  action: string,
  subject: string | null,
  metadata: Record<string, unknown>,
  createdAt?: string,
): MappingAction {
  return {
    kind: 'apply',
    disposition: 'kept',
    targetKind: 'audit-event',
    targetId: action + (subject ? ':' + subject : ''),
    intents: [
      {
        kind: 'audit',
        actorKind: 'system',
        actorId: 'hub-control',
        action,
        subject,
        metadata: redactLegacy(metadata) as Record<string, unknown>,
        ...(createdAt === undefined ? {} : { createdAt }),
      },
    ],
  };
}

/** Resolves a source Account reference to the target label, or a review action. */
function accountOf(
  context: MappingContext,
  provider: string,
  raw: unknown,
  where: string,
): { account: string } | MappingAction {
  if (raw === 'default') {
    return review('legacy-default-account', { where, provider, account: 'default' });
  }
  const value = typeof raw === 'string' ? raw : String(raw ?? '');
  if (value === '') {
    return review('missing-parent-account', { where, provider, account: raw });
  }
  const resolved = context.identities.resolve(provider, value);
  if (!resolved) {
    return review('missing-parent-account', { where, provider, account: value });
  }
  if ('conflict' in resolved) {
    return review('account-identity-conflict', {
      where,
      provider,
      account: value,
      detail: resolved.conflict,
    });
  }
  if (resolved.account === 'default') {
    return review('legacy-default-account', { where, provider, account: value });
  }
  return { account: resolved.account };
}

function isAction(value: { account: string } | MappingAction): value is MappingAction {
  return 'kind' in value;
}

/** Indexes the Hub quota baseline by `provider:capability:account`. */
export function buildQuotaLimits(
  rows: readonly Record<string, unknown>[],
): Map<string, number | null> {
  const limits = new Map<string, number | null>();
  for (const row of rows) {
    const subject = typeof row.subject === 'string' ? row.subject : '';
    const parts = subject.split(':');
    if (parts.length !== 3 || parts.some((part) => part === '')) continue;
    const limit = row.quota_limit;
    const parsed =
      typeof limit === 'number' && Number.isFinite(limit)
        ? limit
        : typeof limit === 'string' && limit.trim() !== '' && Number.isFinite(Number(limit))
          ? Number(limit)
          : null;
    limits.set(parts.join(':'), parsed);
  }
  return limits;
}

/** Prefixes every key with the unit so one flat ledger can hold all units. */
export function recordOf(unit: string, key: string, digest: string, value: unknown): SourceRecord {
  return { unit, key, digest, value };
}

/**
 * Maps one verified source record to its disposition.
 *
 * The mapping never invents a grant: a key whose scope it cannot place is
 * reviewed, an MCP authorization becomes a re-consent, and a Credential it
 * cannot prove is a reconnect. Historical rows (routing, changes, health) are
 * kept as audit entries rather than replayed as live state.
 */
export function mapRecord(record: SourceRecord, context: MappingContext): MappingAction[] {
  const unit = record.unit;
  const table = unit.startsWith('d1:') ? unit.slice(3) : '';
  const row = record.value as Record<string, unknown>;
  const now = context.options.now().toISOString();
  switch (table) {
    case 'provider_accounts': {
      const provider = String(row.provider ?? '');
      const id = String(row.id ?? '');
      const label = String(row.label ?? '');
      if (id === 'default' || label === 'default') {
        return [review('legacy-default-account', { provider, id, label })];
      }
      const resolved = context.identities.resolve(provider, id);
      if (resolved && 'conflict' in resolved) {
        return [
          review('account-identity-conflict', { provider, id, label, detail: resolved.conflict }),
        ];
      }
      const byLabel = context.identities.resolve(provider, label);
      if (byLabel && 'conflict' in byLabel) {
        return [
          review('account-identity-conflict', { provider, id, label, detail: byLabel.conflict }),
        ];
      }
      return [
        {
          kind: 'apply',
          disposition: 'mapped',
          targetKind: 'account',
          targetId: provider + '/' + label,
          intents: [
            {
              kind: 'account',
              provider,
              account: label,
              externalId: id,
              source: 'hub-control',
              note: typeof row.note === 'string' ? row.note : null,
              email: typeof row.email === 'string' ? row.email : null,
            },
          ],
        },
      ];
    }
    case 'credentials': {
      const provider = String(row.provider ?? '');
      const accountId = String(row.account_id ?? '');
      const capability = String(row.capability ?? '');
      const field = String(row.field ?? '');
      const where = provider + '/' + accountId + '/' + capability + '/' + field;
      const account = accountOf(context, provider, accountId, 'credentials');
      if (isAction(account)) return [account];
      const candidate = {
        where,
        provider,
        account: account.account,
        capability,
        field,
        sourceDigest: record.digest,
      };
      if (context.options.credentials === 'reconnect') {
        return [reconnect('credential-policy-reconnect', candidate)];
      }
      if (!context.options.hubStateKey) {
        return [reconnect('credential-key-unavailable', candidate)];
      }
      let plaintext: string;
      try {
        plaintext = decryptHostedField(
          String(row.ciphertext ?? ''),
          { provider, capability, field, accountId },
          context.options.hubStateKey,
        );
      } catch {
        return [reconnect('credential-unverifiable', candidate)];
      }
      if (plaintext === '') return [reconnect('credential-empty', candidate)];
      return [
        {
          kind: 'apply',
          disposition: 'mapped',
          targetKind: 'credential',
          targetId: where,
          reason: 'from hub-control hosted D1',
          intents: [
            {
              kind: 'credential',
              provider,
              account: account.account,
              capability,
              field,
              plaintext,
              fromKeyVersion: 'hub-control-v2',
            },
          ],
        },
      ];
    }
    case 'exhausted_quotas': {
      const provider = String(row.provider ?? '');
      const account = accountOf(context, provider, row.account_id, 'exhausted_quotas');
      if (isAction(account)) return [account];
      const capability = String(row.capability ?? '');
      const until = Number(row.until);
      return [
        audit('quota.exhausted', provider + '/' + account.account + '/' + capability, {
          provider,
          account: account.account,
          capability,
          until: Number.isFinite(until) ? new Date(until * 1000).toISOString() : null,
        }),
      ];
    }
    case 'quota_counts': {
      const provider = String(row.provider ?? '');
      const rawAccount = String(row.account_id ?? '');
      const account = accountOf(context, provider, rawAccount, 'quota_counts');
      if (isAction(account)) return [account];
      const capability = String(row.capability ?? '');
      const used = Number(row.used);
      const windowStart = Number(row.window_start);
      const limit =
        context.quotaLimits.get(provider + ':' + capability + ':' + rawAccount) ??
        context.quotaLimits.get(provider + ':' + capability + ':' + account.account);
      if (limit === undefined || limit === null) {
        return [
          review('quota-limit-unknown', {
            provider,
            account: account.account,
            capability,
            used,
            windowStart,
          }),
        ];
      }
      if (!Number.isFinite(used) || !Number.isFinite(windowStart)) {
        return [
          review('ambiguous-quota-counter', {
            provider,
            account: account.account,
            capability,
            used,
            windowStart,
          }),
        ];
      }
      return [
        {
          kind: 'apply',
          disposition: 'mapped',
          targetKind: 'quota-counter',
          targetId: provider + ':' + account.account + ':' + capability + ':hub:' + windowStart,
          intents: [
            {
              kind: 'quota-counter',
              scope: provider + ':' + account.account,
              metric: capability,
              windowKey: 'hub:' + windowStart,
              unit: 'requests',
              capacity: limit,
              used,
              reason:
                used > limit
                  ? 'imported used exceeds the named limit'
                  : 'imported from hub-control',
            },
          ],
        },
      ];
    }
    case 'quota_window': {
      const startedAt = Number(row.started_at);
      if (!Number.isFinite(startedAt)) return [review('ambiguous-quota-window', row)];
      return [
        {
          kind: 'apply',
          disposition: 'kept',
          targetKind: 'preference',
          targetId: 'quota.window',
          intents: [
            {
              kind: 'preference',
              name: 'quota.window',
              value: { startedAt: new Date(startedAt * 1000).toISOString(), source: 'hub-control' },
            },
          ],
        },
      ];
    }
    case 'quota_limit_baseline': {
      const subject = typeof row.subject === 'string' ? row.subject : '';
      const parts = subject.split(':');
      if (parts.length !== 3 || parts.some((part) => part === '')) {
        return [review('ambiguous-quota-subject', { subject })];
      }
      const limit = row.quota_limit;
      return [
        {
          kind: 'apply',
          disposition: 'kept',
          targetKind: 'preference',
          targetId: 'quota.limit:' + subject,
          intents: [
            {
              kind: 'preference',
              name: 'quota.limit:' + subject,
              value: { limit: limit === null ? null : Number(limit), source: 'hub-control' },
            },
          ],
        },
      ];
    }
    case 'quota_observations': {
      const provider = String(row.provider ?? '');
      const account = accountOf(context, provider, row.account, 'quota_observations');
      if (isAction(account)) return [account];
      const capability = String(row.capability ?? '');
      const bucket = String(row.bucket ?? 'unknown');
      const limit =
        row.quota_limit === null || row.quota_limit === undefined ? null : Number(row.quota_limit);
      const used = row.used === null || row.used === undefined ? null : Number(row.used);
      if (limit === null || used === null) {
        return [
          review('ambiguous-quota-measurement', {
            provider,
            account: account.account,
            capability,
            bucket,
          }),
        ];
      }
      let observedAt: string;
      try {
        observedAt = parseIso(row.observed_at, 'quota_observations.observed_at');
      } catch {
        return [
          review('ambiguous-quota-measurement', {
            provider,
            account: account.account,
            capability,
            bucket,
          }),
        ];
      }
      const headroom =
        row.headroom === null || row.headroom === undefined ? null : Number(row.headroom);
      if (
        headroom !== null &&
        limit > 0 &&
        Math.abs(headroom - ((limit - used) / limit) * 100) > 1
      ) {
        return [
          review('inconsistent-quota-measurement', {
            provider,
            account: account.account,
            capability,
            bucket,
            headroom,
            used,
            limit,
          }),
        ];
      }
      const measurement = typeof row.measurement === 'string' ? safeJson(row.measurement) : null;
      const unit =
        measurement && typeof measurement.unit === 'string' && measurement.unit !== ''
          ? measurement.unit
          : 'requests';
      return [
        {
          kind: 'apply',
          disposition: 'mapped',
          targetKind: 'quota-snapshot',
          targetId: provider + ':' + account.account + ':' + capability + ':' + bucket,
          intents: [
            {
              kind: 'quota-snapshot',
              scope: provider + ':' + account.account,
              metric: capability,
              windowKey: 'hub:' + bucket,
              windowSpec: { kind: 'imported', bucket, source: 'hub-control' },
              unit,
              capacity: Math.max(0, limit),
              used: Math.max(0, used),
              observedAt,
              expiresAt: new Date(
                Date.parse(observedAt) + IMPORTED_OBSERVATION_TTL_MS,
              ).toISOString(),
              source: 'hub-control-import',
              revision: record.digest,
            },
          ],
        },
      ];
    }
    case 'routing_state': {
      return [
        {
          kind: 'apply',
          disposition: 'kept',
          targetKind: 'preference',
          targetId: 'routing.pin',
          intents: [
            {
              kind: 'preference',
              name: 'routing.pin',
              value: {
                pin: row.pin ?? null,
                rotation: Number(row.rotation ?? 0),
                source: 'hub-control',
              },
            },
          ],
        },
      ];
    }
    case 'routing_decisions': {
      const provider =
        row.provider === null || row.provider === undefined ? null : String(row.provider);
      const accountRaw = row.account;
      const account =
        provider === null
          ? null
          : accountOf(context, provider, accountRaw ?? 'default', 'routing_decisions');
      return [
        audit(
          'routing.decision',
          'decision:' + String(row.id ?? ''),
          {
            id: row.id,
            provider,
            account:
              account === null ? null : isAction(account) ? { unresolved: true } : account.account,
            capability: row.capability,
            reason: row.reason,
            outcome: row.outcome,
            headroomPercent: row.headroom_percent,
            detail: row.detail,
            requestId: row.request_id,
            operation: row.operation,
            final: row.final,
          },
          typeof row.created_at === 'string' ? safeIso(row.created_at) : undefined,
        ),
      ];
    }
    case 'control_changes': {
      return [
        audit(
          'control.change.' + String(row.category ?? 'unknown'),
          String(row.subject ?? ''),
          {
            category: row.category,
            subject: row.subject,
            before: row.before_value,
            after: row.after_value,
            actor: row.actor,
          },
          typeof row.created_at === 'string' ? safeIso(row.created_at) : undefined,
        ),
      ];
    }
    case 'health_observations': {
      return [
        audit(
          'health.observation',
          String(row.component ?? ''),
          { component: row.component, status: row.status, summary: row.summary },
          typeof row.checked_at === 'string' ? safeIso(row.checked_at) : undefined,
        ),
      ];
    }
    case 'collector_runs': {
      return [
        {
          kind: 'apply',
          disposition: 'kept',
          targetKind: 'preference',
          targetId: 'collector.legacy',
          intents: [
            {
              kind: 'preference',
              name: 'collector.legacy',
              value: {
                lastAttemptAt: row.last_attempt_at ?? null,
                lastSuccessAt: row.last_success_at ?? null,
                lastErrorAt: row.last_error_at ?? null,
                lastError:
                  row.last_error === null || row.last_error === undefined
                    ? null
                    : truncate(String(row.last_error)),
                source: 'hub-control',
              },
            },
          ],
        },
      ];
    }
    case 'control_records': {
      return mapControlRecord(record);
    }
    case 'access_keys': {
      return mapAccessKey(record, context, now);
    }
    default:
      return [review('unmapped-source-table', { unit, key: record.key })];
  }
}

function mapControlRecord(record: SourceRecord): MappingAction[] {
  const row = record.value as Record<string, unknown>;
  const collection = String(row.collection ?? '');
  const key = String(row.key ?? '');
  let value: unknown = row.value;
  if (typeof row.value === 'string') {
    try {
      value = JSON.parse(row.value);
    } catch {
      return [review('unreadable-control-record', { collection, key, changedAt: row.changed_at })];
    }
  }
  const base = { collection, key, version: row.version, changedAt: row.changed_at };
  switch (collection) {
    case 'mcp-authorizations':
      return [reconnect('mcp-authorization-needs-consent', { ...base, authorization: value })];
    case 'key-retirements':
    case 'key-rotations':
    case 'drift':
    case 'credential-checks':
    case 'credential-check-runs':
      return [audit('control.record.' + collection, collection + '/' + key, { ...base, value })];
    case 'flow-instances':
    case 'runs':
    case 'allowances':
      return [review('flow-record-requires-review', { ...base, value })];
    default:
      return [review('unmapped-collection', { ...base })];
  }
}

function mapAccessKey(record: SourceRecord, context: MappingContext, now: string): MappingAction[] {
  const row = record.value as Record<string, unknown>;
  const id = String(row.id ?? '');
  let entry: Record<string, unknown>;
  try {
    entry = JSON.parse(String(row.record ?? '')) as Record<string, unknown>;
  } catch {
    return [review('unreadable-access-key', { id })];
  }
  const key = (entry.key ?? {}) as Record<string, unknown>;
  const type = String(key.type ?? '');
  const revokedAt =
    row.revoked_at === null
      ? null
      : typeof row.revoked_at === 'string'
        ? safeIso(row.revoked_at)
        : null;
  if (type === 'gateway') {
    const digest = typeof row.digest === 'string' ? row.digest : '';
    if (digest === '') return [review('missing-key-digest', { id, type })];
    const expiresAt = typeof key.expiresAt === 'string' ? safeIso(key.expiresAt) : null;
    if (expiresAt !== null && Date.parse(expiresAt) <= Date.parse(now) && revokedAt === null) {
      return [drop('expired-key')];
    }
    const scopes: string[] = ['hub:type=gateway', 'hub:imported=retired'];
    if (typeof key.operation === 'string') scopes.push('hub:operation=' + key.operation);
    if (typeof key.catalogId === 'string') scopes.push('hub:catalog=' + key.catalogId);
    if (key.allAccounts === true) scopes.push('hub:accounts=all');
    else if (Array.isArray(key.accounts)) {
      for (const raw of key.accounts) {
        const scope = (raw ?? {}) as Record<string, unknown>;
        const provider = String(scope.provider ?? '');
        const resolved = accountOf(context, provider, scope.account, 'access_keys.gateway');
        if (isAction(resolved)) return [resolved];
        scopes.push('hub:account=' + provider + '/' + resolved.account);
      }
    }
    return [
      {
        kind: 'apply',
        disposition: 'kept',
        targetKind: 'gateway-key',
        targetId: id,
        reason: 'imported retired: cutover reissues gateway keys',
        intents: [
          {
            kind: 'gateway-key',
            keyHash: digest,
            label: typeof key.label === 'string' ? key.label : 'imported:' + id,
            scopes,
            createdAt: typeof key.createdAt === 'string' ? safeIso(key.createdAt) : now,
            revokedAt: revokedAt ?? now,
          },
        ],
      },
    ];
  }
  if (type === 'r2') {
    const provider = 'cloudflare';
    const account = accountOf(context, provider, key.account, 'access_keys.r2');
    if (isAction(account)) return [account];
    const token = (entry.providerToken ?? {}) as Record<string, unknown>;
    const tokenId = typeof token.tokenId === 'string' ? token.tokenId : '';
    if (tokenId === '')
      return [review('missing-native-token-id', { id, account: account.account })];
    const accountId =
      typeof token.accountId === 'string' && token.accountId !== ''
        ? token.accountId
        : context.identities.byLabel.get(provider + ':' + account.account);
    if (!accountId) return [review('missing-parent-account', { id, account: account.account })];
    const bucket = String(key.bucket ?? '');
    const expiresAt = typeof key.expiresAt === 'string' ? safeIso(key.expiresAt) : null;
    if (bucket === '' || expiresAt === null) {
      return [review('incomplete-native-key', { id, account: account.account, bucket, expiresAt })];
    }
    const jurisdiction = oneOf(key.jurisdiction, ['default', 'eu', 'us', 'fedramp'], 'default');
    const permission = oneOf(key.permission, ['read', 'read-write'], 'read');
    return [
      {
        kind: 'apply',
        disposition: 'kept',
        targetKind: 'r2-key',
        targetId: id,
        reason: 'native grant metadata kept for revoke',
        intents: [
          {
            kind: 'r2-key',
            account: account.account,
            accountId,
            bucket,
            jurisdiction,
            permission,
            label: typeof key.label === 'string' ? key.label : 'imported:' + id,
            expiresAt,
            accessKeyId: tokenId,
            endpoint: 'https://' + accountId + '.r2.cloudflarestorage.com',
            createdAt: typeof key.createdAt === 'string' ? safeIso(key.createdAt) : now,
            revokedAt,
            pendingToken: {
              issuer: 'cloudflare',
              source: 'hub-control',
              accountId,
              tokenId,
            },
          },
        ],
      },
    ];
  }
  return [review('unmapped-access-key-type', { id, type })];
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

function safeIso(value: string): string {
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : new Date(0).toISOString();
}

function safeJson(value: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(value);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** A local file record that is not the Credentials document. */
export function mapLocalFile(file: string, bytes: Buffer, digest: string): MappingAction[] {
  if (file === 'routing-pin.json') {
    const parsed = safeJson(bytes.toString('utf8'));
    if (!parsed) return [review('unreadable-local-file', { file, digest })];
    return [
      {
        kind: 'apply',
        disposition: 'kept',
        targetKind: 'preference',
        targetId: 'routing.pin',
        intents: [
          {
            kind: 'preference',
            name: 'routing.pin',
            value: { ...parsed, source: 'hub-local-storage' },
          },
        ],
      },
    ];
  }
  if (file === 'quota-counter.json') {
    const parsed = safeJson(bytes.toString('utf8'));
    if (!parsed) return [review('unreadable-local-file', { file, digest })];
    return [
      {
        kind: 'apply',
        disposition: 'kept',
        targetKind: 'preference',
        targetId: 'quota.counter.legacy',
        intents: [
          {
            kind: 'preference',
            name: 'quota.counter.legacy',
            value: { ...parsed, source: 'hub-local-storage' },
          },
        ],
      },
    ];
  }
  if (
    [
      'access-keys.sqlite',
      'control-records.sqlite',
      'credential-checks.key',
      'decisions.sqlite',
      'observations.sqlite',
    ].includes(file)
  ) {
    return [drop('binary-state-not-imported')];
  }
  return [review('unmapped-local-file', { file, digest, bytes: bytes.length })];
}
