import { Injectable } from '@nestjs/common';
import {
  type AccountSummary,
  type Capability,
  type ControlChange,
  type ControlSettings,
  type CredentialField,
  type CredentialVerificationHistory,
  type DecisionPage,
  type DecisionQuery,
  type HealthSignal,
  type ProviderName,
  type QuotaReport,
  type RoutingDecision,
  type RoutingOperation,
  type RoutingReadiness,
  type RoutingReadinessCandidate,
  type ScopeReason,
  type SystemDiagnostics,
} from '@ostia/contracts';
import { CONTROL_API_URL } from '../config';
import { asIso, asJson, asNumber } from '../platform/database-values';
import { SqlDatabase } from '../platform/database';
import {
  CredentialStore,
  type CredentialAddress,
  type CredentialMetadata,
} from '../platform/credentials/credential-store';
import type { AuditActor } from '../platform/identity/principal';
import { publicProxyStatusUrl, proxyStatusRequest, type ProxyStatus } from '../proxy/proxy-status';
import { AnalyticsReadModel } from './read-model';
import { DEFAULT_ACCOUNT, isAccountLabel, parseScope } from './scope';

type AdmissionRow = {
  seq: unknown;
  attempt_id: string;
  request_id: string | null;
  scope: string;
  metric: string;
  unit: string;
  requested: unknown;
  allowed: boolean;
  reason: string;
  pinned: boolean;
  remaining_before: unknown;
  remaining_after: unknown;
  created_at: unknown;
};

type AuditRow = {
  id: unknown;
  actor_kind: string;
  actor_id: string;
  action: string;
  subject: string | null;
  metadata: unknown;
  created_at: unknown;
};

type AccountMetadataRow = {
  provider: string;
  account: string;
  note: string | null;
  email: string | null;
};

const ADMISSION_COLUMNS = `seq, attempt_id, request_id, scope, metric, unit, requested, allowed,
  reason, pinned, remaining_before, remaining_after, created_at`;

const DEFAULT_QUOTA_CACHE_TTL_MS = 60_000;

@Injectable()
export class ControlReadModel {
  constructor(
    private readonly db: SqlDatabase,
    private readonly credentials: CredentialStore,
    private readonly analytics: AnalyticsReadModel,
  ) {}

  // ------------------------------------------------------------------ trace

  /** Recent quota decisions, newest first; the routing trace's source. */
  async decisions(workspaceId: string, query: DecisionQuery = {}): Promise<RoutingDecision[]> {
    return (await this.decisionPage(workspaceId, query)).decisions;
  }

  async decisionPage(workspaceId: string, query: DecisionQuery = {}): Promise<DecisionPage> {
    const limit = Math.min(Math.max(query.limit ?? 50, 1), 500);
    return await this.db.withWorkspace(workspaceId, async (db) => {
      const conditions = ['workspace_id = $1'];
      const values: unknown[] = [workspaceId];
      const add = (condition: (index: number) => string, value: unknown) => {
        values.push(value);
        conditions.push(condition(values.length));
      };
      if (query.before !== undefined) add((index) => `seq < $${index}`, query.before);
      if (query.from !== undefined) add((index) => `created_at >= $${index}`, query.from);
      if (query.to !== undefined) add((index) => `created_at <= $${index}`, query.to);
      if (query.capability !== undefined) {
        values.push(`%:${query.capability}:%`);
        conditions.push(`scope LIKE $${values.length}`);
      }
      if (query.provider !== undefined) {
        values.push(`${query.provider}:%`);
        conditions.push(`scope LIKE $${values.length}`);
      }
      if (query.account !== undefined) {
        values.push(`%:${query.account}`);
        conditions.push(`scope LIKE $${values.length}`);
      }
      if (query.outcome !== undefined)
        add((index) => `allowed = $${index}`, query.outcome === 'sent');
      values.push(limit + 1);
      const rows = await db.query<AdmissionRow>(
        `SELECT ${ADMISSION_COLUMNS} FROM quota_admissions
         WHERE ${conditions.join(' AND ')}
         ORDER BY seq DESC LIMIT $${values.length}`,
        values,
      );
      const page = rows.slice(0, limit).map(decisionFrom);
      return {
        decisions: page,
        nextBefore: rows.length > limit ? Number(rows[limit - 1]!.seq) : null,
      };
    });
  }

  /** Every admission of one trace: the numeric id or the request id. */
  async trace(workspaceId: string, id: string): Promise<RoutingDecision[]> {
    return await this.db.withWorkspace(workspaceId, async (db) => {
      const numeric = /^\d+$/u.test(id) ? Number(id) : undefined;
      const rows =
        numeric === undefined
          ? await db.query<AdmissionRow>(
              `SELECT ${ADMISSION_COLUMNS} FROM quota_admissions
               WHERE workspace_id = $1 AND (request_id = $2 OR attempt_id = $2)
               ORDER BY seq`,
              [workspaceId, id],
            )
          : await db.query<AdmissionRow>(
              `SELECT ${ADMISSION_COLUMNS} FROM quota_admissions
               WHERE workspace_id = $1 AND (
                 request_id = (SELECT request_id FROM quota_admissions WHERE seq = $2)
                 OR attempt_id = (SELECT attempt_id FROM quota_admissions WHERE seq = $2)
               )
               ORDER BY seq`,
              [workspaceId, numeric],
            );
      return rows.map(decisionFrom);
    });
  }

  // -------------------------------------------------------------- readiness

  /** What each capability's routing would do right now, per operation. */
  async readiness(workspaceId: string): Promise<RoutingReadiness[]> {
    const [reports, pin] = await Promise.all([
      this.analytics.reports(workspaceId),
      this.analytics.pin(workspaceId),
    ]);
    const rows: RoutingReadiness[] = [];
    for (const report of reports) {
      for (const operation of ['notify', 'act', 'create'] as const) {
        const entry = report.eligibility?.find((item) => item.operation === operation);
        if (!entry) continue;
        rows.push(readinessFor(report, operation, pin, reports));
      }
    }
    return rows;
  }

  // ------------------------------------------------------------- diagnostics

  /** Liveness of the API, its durable state and the proxy path. */
  async diagnostics(workspaceId: string): Promise<SystemDiagnostics> {
    const now = new Date().toISOString();
    const [state, collector, proxy] = await Promise.all([
      this.checkState(),
      this.analytics.collector(workspaceId),
      checkProxy(),
    ]);
    const current: HealthSignal[] = [
      {
        component: 'api',
        status: 'operational',
        summary: 'The Control API answered this check.',
        checkedAt: now,
      },
      state,
      proxy[0],
      proxy[1],
    ];
    const history: HealthSignal[] =
      collector === null
        ? []
        : [
            ...(collector.lastSuccessAt
              ? [
                  {
                    component: 'state' as const,
                    status: 'operational' as const,
                    summary: 'The quota collector last succeeded.',
                    checkedAt: collector.lastSuccessAt,
                  },
                ]
              : []),
            ...(collector.lastErrorAt
              ? [
                  {
                    component: 'state' as const,
                    status: 'degraded' as const,
                    summary: collector.lastError
                      ? `The quota collector failed: ${collector.lastError}`
                      : 'The quota collector failed.',
                    checkedAt: collector.lastErrorAt,
                  },
                ]
              : []),
          ];
    return { current, history };
  }

  private async checkState(): Promise<HealthSignal> {
    try {
      await this.db.query('SELECT 1');
      return {
        component: 'state',
        status: 'operational',
        summary: 'PostgreSQL answered this check.',
        checkedAt: new Date().toISOString(),
      };
    } catch {
      return {
        component: 'state',
        status: 'unavailable',
        summary: 'The API could not read its durable state.',
        checkedAt: new Date().toISOString(),
      };
    }
  }

  // ---------------------------------------------------------------- settings

  async settings(workspaceId: string): Promise<ControlSettings> {
    const [metadata, accounts] = await Promise.all([
      this.credentials.list(workspaceId),
      this.accounts(workspaceId),
    ]);
    const month = currentMonth();
    return {
      dataDir: 'PostgreSQL (managed state)',
      quotaWindow: month,
      // Allowance limits are Provider snapshots now (ADR 0013: policy is code,
      // observations are runtime data); the legacy per-Capability call limit
      // table has no rows in this deployment.
      quotas: {},
      quotaCacheTtlMs: DEFAULT_QUOTA_CACHE_TTL_MS,
      apiUrl: CONTROL_API_URL,
      proxyStatusUrl: publicProxyStatusUrl(),
      credentials: {
        path: 'encrypted Credential store (PostgreSQL)',
        present: metadata.length > 0,
        accounts,
        fields: metadata.map((row) => credentialField(row)),
      },
    };
  }

  /** Every Account label: stored Credential addresses plus account metadata. */
  async accounts(workspaceId: string): Promise<AccountSummary[]> {
    const [metadata, rows] = await Promise.all([
      this.credentials.list(workspaceId),
      this.db.withWorkspace(workspaceId, (db) =>
        db.query<AccountMetadataRow>(
          'SELECT provider, account, note, email FROM account_metadata WHERE workspace_id = $1',
          [workspaceId],
        ),
      ),
    ]);
    const merged = new Map<string, AccountSummary>();
    for (const row of metadata) {
      const provider = row.provider as ProviderName;
      if (provider === undefined) continue;
      merged.set(key(provider, row.account), {
        provider,
        account: row.account,
        note: null,
        email: null,
      });
    }
    for (const row of rows) {
      const provider = row.provider as ProviderName;
      const existing = merged.get(key(provider, row.account));
      merged.set(key(provider, row.account), {
        provider,
        account: row.account,
        note: row.note,
        email: row.email,
        ...(existing?.note && !row.note ? { note: existing.note } : {}),
      });
    }
    return [...merged.values()].sort(
      (a, b) => a.provider.localeCompare(b.provider) || a.account.localeCompare(b.account),
    );
  }

  async createAccount(
    workspaceId: string,
    input: { provider: ProviderName; account: string; note?: string; email?: string },
  ): Promise<AccountSummary> {
    if (!isAccountLabel(input.account)) throw new Error('Invalid Account label');
    await this.db.withWorkspace(workspaceId, (db) =>
      db.query(
        `INSERT INTO account_metadata (workspace_id, provider, account, note, email)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (workspace_id, provider, account)
         DO UPDATE SET note = EXCLUDED.note, email = EXCLUDED.email, updated_at = now()`,
        [workspaceId, input.provider, input.account, input.note ?? null, input.email ?? null],
      ),
    );
    return {
      provider: input.provider,
      account: input.account,
      note: input.note ?? null,
      email: input.email ?? null,
    };
  }

  async updateAccount(
    workspaceId: string,
    input: {
      provider: ProviderName;
      account: string;
      renameTo?: string;
      note?: string | null;
      email?: string | null;
    },
    actor: AuditActor,
  ): Promise<AccountSummary> {
    const target = input.renameTo ?? input.account;
    if (!isAccountLabel(target)) throw new Error('Invalid Account label');
    if (target !== input.account) {
      const fields = (await this.credentials.list(workspaceId)).filter(
        (row) => row.provider === input.provider && row.account === input.account,
      );
      for (const field of fields) {
        const address: CredentialAddress = {
          workspaceId,
          provider: field.provider,
          account: field.account,
          capability: field.capability,
          field: field.field,
        };
        const value = await this.credentials.read(address, actor);
        if (value === undefined) continue;
        await this.credentials.put({ ...address, account: target }, value, actor);
        await this.credentials.delete(address, actor);
      }
      await this.db.withWorkspace(workspaceId, async (db) => {
        await db.query(
          `UPDATE account_metadata SET account = $3, updated_at = now()
           WHERE workspace_id = $1 AND provider = $2 AND account = $4`,
          [workspaceId, input.provider, target, input.account],
        );
      });
    }
    await this.db.withWorkspace(workspaceId, async (db) => {
      const rows = await db.query<{ note: string | null; email: string | null }>(
        'SELECT note, email FROM account_metadata WHERE workspace_id = $1 AND provider = $2 AND account = $3',
        [workspaceId, input.provider, target],
      );
      const note = input.note === undefined ? (rows[0]?.note ?? null) : input.note;
      const email = input.email === undefined ? (rows[0]?.email ?? null) : input.email;
      await db.query(
        `INSERT INTO account_metadata (workspace_id, provider, account, note, email)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (workspace_id, provider, account)
         DO UPDATE SET note = EXCLUDED.note, email = EXCLUDED.email, updated_at = now()`,
        [workspaceId, input.provider, target, note, email],
      );
    });
    return {
      provider: input.provider,
      account: target,
      note: input.note ?? null,
      email: input.email ?? null,
    };
  }

  /** Removes an Account's stored Credentials and its metadata. */
  async deleteAccount(
    workspaceId: string,
    provider: ProviderName,
    account: string,
    actor: AuditActor,
  ): Promise<boolean> {
    const fields = (await this.credentials.list(workspaceId)).filter(
      (row) => row.provider === provider && row.account === account,
    );
    for (const field of fields) {
      await this.credentials.delete(
        {
          workspaceId,
          provider: field.provider,
          account: field.account,
          capability: field.capability,
          field: field.field,
        },
        actor,
      );
    }
    const deleted = await this.db.withWorkspace(workspaceId, (db) =>
      db.query(
        'DELETE FROM account_metadata WHERE workspace_id = $1 AND provider = $2 AND account = $3 RETURNING account',
        [workspaceId, provider, account],
      ),
    );
    return fields.length > 0 || deleted.length > 0;
  }

  /** Stores one Credential field; an empty value removes it. */
  async updateCredential(
    workspaceId: string,
    input: {
      provider: ProviderName;
      account?: string;
      capability: Capability;
      field: string;
      value: string;
    },
    actor: AuditActor,
  ): Promise<CredentialField> {
    const address: CredentialAddress = {
      workspaceId,
      provider: input.provider,
      account: input.account ?? DEFAULT_ACCOUNT,
      capability: input.capability,
      field: input.field,
    };
    if (input.value === '') await this.credentials.delete(address, actor);
    else await this.credentials.put(address, input.value, actor);
    const row = (await this.credentials.list(workspaceId)).find(
      (item) =>
        item.provider === address.provider &&
        item.account === address.account &&
        item.capability === address.capability &&
        item.field === address.field,
    );
    return row
      ? credentialField(row)
      : {
          provider: address.provider as ProviderName,
          account: address.account,
          capability: address.capability as Capability,
          field: address.field,
          configured: false,
          source: 'missing',
        };
  }

  // ------------------------------------------------------------------ audit

  /** The audit trail as the dashboard's change list. */
  async changes(workspaceId: string): Promise<ControlChange[]> {
    return await this.db.withWorkspace(workspaceId, async (db) => {
      const rows = await db.query<AuditRow>(
        `SELECT id, actor_kind, actor_id, action, subject, metadata, created_at
         FROM audit_events WHERE workspace_id = $1 ORDER BY id DESC LIMIT 100`,
        [workspaceId],
      );
      return rows.map(changeFrom);
    });
  }

  /**
   * Credential verification history.
   *
   * Providers record a verification as an audit event; a Workspace that never
   * verified anything answers an empty list, and the Connections screen shows
   * its honest empty state.
   */
  async credentialVerifications(workspaceId: string): Promise<CredentialVerificationHistory[]> {
    return await this.db.withWorkspace(workspaceId, async (db) => {
      const rows = await db.query<AuditRow>(
        `SELECT id, actor_kind, actor_id, action, subject, metadata, created_at
         FROM audit_events
         WHERE workspace_id = $1 AND action LIKE 'credential.verify%'
         ORDER BY id DESC LIMIT 500`,
        [workspaceId],
      );
      const grouped = new Map<
        string,
        {
          provider: ProviderName;
          account: string;
          capability: Capability;
          history: {
            id: string;
            state: ReturnType<typeof verificationState>;
            checkedAt: string;
            message: string;
            current: boolean;
          }[];
        }
      >();
      for (const row of rows) {
        const metadata = asJson<Record<string, unknown>>(row.metadata);
        const provider = metadata.provider;
        const account = metadata.account;
        const capability = metadata.capability;
        if (
          typeof provider !== 'string' ||
          typeof account !== 'string' ||
          typeof capability !== 'string'
        )
          continue;
        const entry = {
          id: String(row.id),
          state: verificationState(metadata.state),
          checkedAt: asIso(row.created_at),
          message: typeof metadata.message === 'string' ? metadata.message : '',
          current: false,
        };
        const id = key2(provider, account, capability);
        const existing = grouped.get(id);
        if (existing) existing.history = [...existing.history, entry];
        else
          grouped.set(id, {
            provider: provider as ProviderName,
            account,
            capability: capability as Capability,
            history: [entry],
          });
      }
      return [...grouped.values()].map((row) => {
        const [first, ...rest] = row.history;
        return {
          ...row,
          history: first ? [{ ...first, current: true }, ...rest] : [],
        };
      });
    });
  }
}

function key(provider: string, account: string): string {
  return JSON.stringify([provider, account]);
}

function key2(provider: string, account: string, capability: string): string {
  return JSON.stringify([provider, account, capability]);
}

function credentialField(row: CredentialMetadata): CredentialField {
  return {
    provider: row.provider as ProviderName,
    account: row.account,
    capability: row.capability as Capability,
    field: row.field,
    configured: true,
    source: 'encrypted-store',
  };
}

function decisionFrom(row: AdmissionRow): RoutingDecision {
  const identity = parseScope(row.scope);
  return {
    requestId: row.request_id ?? row.attempt_id,
    operation: null,
    final: true,
    id: Number(row.seq),
    provider: identity?.provider ?? null,
    account: identity?.account ?? null,
    capability: identity?.capability ?? 'notifications',
    reason: row.pinned ? 'pinned' : row.allowed ? 'highest-headroom' : 'fallback',
    headroomPercent:
      row.remaining_after === null
        ? null
        : row.remaining_before !== null && asNumber(row.remaining_before) > 0
          ? Math.round((asNumber(row.remaining_after) / asNumber(row.remaining_before)) * 100)
          : null,
    outcome: row.allowed ? 'sent' : 'failed',
    detail: row.allowed ? null : `Admission denied: ${row.reason}`,
    createdAt: asIso(row.created_at),
  };
}

function readinessFor(
  report: QuotaReport,
  operation: Exclude<RoutingOperation, 'destroy'>,
  pin: ProviderName | null,
  reports: readonly QuotaReport[],
): RoutingReadiness {
  const candidates: RoutingReadinessCandidate[] = reports
    .filter((row) => row.eligibility?.some((item) => item.operation === operation))
    .map((row) => ({
      provider: row.provider,
      account: row.account,
      headroomPercent: row.headroomPercent,
      reason: (row.eligibility?.find((item) => item.operation === operation)?.reason ??
        'operation-unsupported') as ScopeReason,
    }));
  const eligible = candidates.filter(
    (candidate) => candidate.reason === 'ready' || candidate.reason === 'low-allowance',
  );
  const selected = eligible.toSorted(
    (a, b) => (b.headroomPercent ?? -1) - (a.headroomPercent ?? -1),
  )[0];
  const alternative = eligible.find(
    (candidate) =>
      candidate.provider !== selected?.provider || candidate.account !== selected?.account,
  );
  return {
    capability: report.capability,
    operation,
    ready: selected !== undefined,
    blockedByAllowance: !report.unknown && (report.headroomPercent ?? 0) <= 0,
    pin,
    candidate: selected
      ? {
          provider: selected.provider,
          account: selected.account,
          headroomPercent: selected.headroomPercent,
        }
      : null,
    alternative: alternative
      ? { provider: alternative.provider, account: alternative.account }
      : null,
    candidates,
  };
}

function changeFrom(row: AuditRow): ControlChange {
  const metadata = asJson<Record<string, unknown>>(row.metadata);
  const category = changeCategory(row.action, metadata);
  return {
    id: Number(row.id),
    category,
    subject: row.subject ?? row.action,
    before: stringValue(metadata.before ?? metadata.fromVersion),
    after: stringValue(metadata.after ?? metadata.toVersion),
    actor: `${row.actor_kind}:${row.actor_id}`,
    createdAt: asIso(row.created_at),
  };
}

function changeCategory(
  action: string,
  metadata: Record<string, unknown>,
): ControlChange['category'] {
  if (action.startsWith('pin.')) return 'pin';
  if (action.startsWith('account.')) return 'account';
  if (action.startsWith('quota')) return 'quota-limit';
  if (action.startsWith('credential.')) return 'credential';
  if (metadata.category === 'pin') return 'pin';
  if (metadata.category === 'account') return 'account';
  if (metadata.category === 'quota-limit') return 'quota-limit';
  return 'credential';
}

function stringValue(value: unknown): string | null {
  return value === undefined || value === null ? null : String(value);
}

function verificationState(
  value: unknown,
): CredentialVerificationHistory['history'][number]['state'] {
  return value === 'verified' ||
    value === 'incomplete' ||
    value === 'unsupported' ||
    value === 'rejected' ||
    value === 'unavailable'
    ? value
    : 'unavailable';
}

function currentMonth(): { startedAt: string; resetsAt: string } {
  const now = new Date();
  const startedAt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const resetsAt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return { startedAt: startedAt.toISOString(), resetsAt: resetsAt.toISOString() };
}

async function checkProxy(): Promise<[HealthSignal, HealthSignal]> {
  const stamp = () => new Date().toISOString();
  try {
    const { url, headers } = proxyStatusRequest();
    const response = await fetch(url, {
      headers,
      signal: AbortSignal.timeout(4000),
      redirect: 'error',
    });
    if (!response.ok) {
      return [
        {
          component: 'proxy',
          status: 'unavailable',
          summary: `Proxy status returned HTTP ${response.status}.`,
          checkedAt: stamp(),
        },
        {
          component: 'upstream',
          status: 'unknown',
          summary: 'The proxy could not report upstream reachability.',
          checkedAt: stamp(),
        },
      ];
    }
    const status = (await response.json()) as ProxyStatus;
    if (typeof status.activeConnections !== 'number') throw new Error('Invalid proxy response');
    return [
      {
        component: 'proxy',
        status: status.lastError ? 'degraded' : 'operational',
        summary: status.lastError
          ? 'Proxy metrics responded and include a relay error.'
          : 'Proxy metrics responded.',
        checkedAt: stamp(),
      },
      status.upstream
        ? {
            component: 'upstream',
            status: status.upstream.reachable ? 'operational' : 'unavailable',
            summary: status.upstream.reachable
              ? 'MySQL accepted a TCP connection from the proxy.'
              : 'The proxy could not open a TCP connection to MySQL.',
            checkedAt: status.upstream.checkedAt,
          }
        : {
            component: 'upstream',
            status: 'unknown',
            summary: 'The proxy has not reported an upstream TCP check.',
            checkedAt: stamp(),
          },
    ];
  } catch {
    return [
      {
        component: 'proxy',
        status: 'unavailable',
        summary: 'The proxy status endpoint did not respond.',
        checkedAt: stamp(),
      },
      {
        component: 'upstream',
        status: 'unknown',
        summary: 'The proxy could not report upstream reachability.',
        checkedAt: stamp(),
      },
    ];
  }
}
