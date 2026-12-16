import { Injectable } from '@nestjs/common';
import type { QuotaWindow } from '@ostia/contracts';
import { CredentialAdapters } from '../credentials/credential-adapters';
import { createHash, randomUUID } from 'node:crypto';
import { ProviderHttpError } from '../capabilities/http';
import { ControlRecords } from '../operations/control-records';
import type {
  AllowanceMetric,
  CollectedAllowance,
  ProviderCollector,
} from './collectors/allowance';
import { CollectorRegistry } from './collectors/collector-registry';
import { context7Teamspace } from './collectors/context7.collector';
import { reportQuotaDrift } from './drift-forum';
import type { QuotaKey } from './quota-counter';

export type AllowanceEvidence = CollectedAllowance & {
  scope: string;
  credentialId?: string;
};
type Debit = {
  id: string;
  acceptedAt: number;
  confirmedAt?: number;
  amounts: Record<string, number>;
};
type Settlement = { held: number; confirmed: number; latest: number };
type AllowanceState = {
  evidence?: AllowanceEvidence;
  debits: readonly Debit[];
  settled?: Record<string, Settlement>;
  recentlyConfirmed?: readonly string[];
  nextFetch?: number;
  lease?: string;
  leaseUntil?: number;
  blockedUntil?: number;
  teamspace?: string;
  baseline?: Record<string, { endsAt: string | null; used: number }>;
};

type AccountBinding = { scope: string; expiresAt: number };
type MeasuredSource = {
  collector: ProviderCollector;
  credentials: Readonly<Record<string, string>>;
  credentialId: string;
  scope: string;
  target: QuotaKey;
  measured?: CollectedAllowance;
};

const context7Primary = 'primary:context7:ai';
const minutes = 60_000;

function currentEvidence(evidence: AllowanceEvidence) {
  return evidence.expiresAt > Date.now() && evidence.metrics.every((metric) => metric.window);
}

function reserved(state: AllowanceState, metric: string) {
  return state.debits.reduce(
    (used, debit) => used + (debit.amounts[metric] ?? 0),
    state.settled?.[metric]?.held ?? 0,
  );
}

function remaining(state: AllowanceState, metric: AllowanceMetric) {
  return Math.max(0, metric.limit - metric.used - reserved(state, metric.metric));
}

function reconcileDebits(
  previous: AllowanceEvidence,
  next: AllowanceEvidence,
  debits: readonly Debit[],
) {
  return debits.flatMap((debit) => {
    const amounts = Object.fromEntries(
      Object.entries(debit.amounts).filter(([name]) => {
        const window = next.metrics.find((metric) => metric.metric === name)?.window;
        const last = previous.metrics.find((metric) => metric.metric === name)?.window;
        if (
          !window ||
          !last ||
          window.kind !== last.kind ||
          window.kind === 'lifetime' ||
          !last.endsAt
        )
          return true;
        if (!debit.confirmedAt) return true;
        if (window.kind === 'rolling') return debit.confirmedAt >= Date.parse(window.startsAt);
        return !rollsOver(last, window, next.cutoff, debit.confirmedAt);
      }),
    );
    return Object.keys(amounts).length ? [{ ...debit, amounts }] : [];
  });
}

function rollsOver(previous: QuotaWindow, next: QuotaWindow, cutoff: number, latest: number) {
  return (
    previous.kind === next.kind &&
    previous.kind !== 'rolling' &&
    previous.kind !== 'lifetime' &&
    previous.endsAt !== null &&
    next.endsAt !== null &&
    previous.endsAt < next.endsAt &&
    Date.parse(previous.endsAt) <= cutoff &&
    latest < Date.parse(previous.endsAt)
  );
}

function settleWindows(
  previous: AllowanceEvidence,
  next: AllowanceEvidence,
  settled: Record<string, Settlement> = {},
) {
  return Object.fromEntries(
    Object.entries(settled).filter(([name, item]) => {
      const oldWindow = previous.metrics.find((metric) => metric.metric === name)?.window;
      const newWindow = next.metrics.find((metric) => metric.metric === name)?.window;
      return (
        !(oldWindow && newWindow && rollsOver(oldWindow, newWindow, next.cutoff, item.latest)) &&
        !(next.includesAcceptedThrough !== undefined && item.latest <= next.includesAcceptedThrough)
      );
    }),
  );
}

@Injectable()
export class ProviderAllowances {
  constructor(
    private readonly records: ControlRecords,
    private readonly credentials: CredentialAdapters,
    private readonly collectors: CollectorRegistry,
  ) {}

  private candidate({ provider, capability, account }: QuotaKey): MeasuredSource | undefined {
    const collector = this.collectors.find(provider, capability);
    if (!collector || !this.credentials.isConfigured(provider, capability, account))
      return undefined;
    const values = this.credentials.get(provider, capability, account);
    if (collector.fields.some((field) => !values[field])) return undefined;
    if (provider !== 'context7') {
      const configured = this.credentials
        .accounts(provider)
        .find((name) => this.credentials.isConfigured(provider, capability, name));
      const primary = configured
        ? this.credentials.get(provider, capability, configured)
        : undefined;
      if (!primary || collector.fields.some((field) => primary[field] !== values[field]))
        return undefined;
    }
    const identity = collector.fields.map((field) => values[field]).join('\0');
    const credentialId = createHash('sha256').update(`${provider}\0${identity}`).digest('hex');
    const scope = `primary:${provider}:${capability}`;
    return {
      collector,
      credentials: values,
      credentialId,
      scope,
      target: { provider, capability, account },
    };
  }

  private bindingKey(source: MeasuredSource) {
    return `context7-credential:${source.credentialId}`;
  }

  private async source(
    target: QuotaKey,
    allowExpired = false,
  ): Promise<MeasuredSource | undefined> {
    const source = this.candidate(target);
    if (!source || source.target.provider !== 'context7') return source;
    const binding = await this.records.read<AccountBinding>('allowances', this.bindingKey(source));
    if (!binding || (!allowExpired && binding.value.expiresAt <= Date.now())) return undefined;
    return { ...source, scope: binding.value.scope };
  }

  private matches(source: MeasuredSource, evidence: AllowanceEvidence) {
    return source.target.provider === 'context7' || source.credentialId === evidence.credentialId;
  }

  private async context7Scope(teamspace: string, credentialId: string, cutoff: number) {
    for (let attempt = 0; attempt < 4; attempt++) {
      const primary = await this.records.read<AllowanceState>('allowances', context7Primary);
      if (primary?.value.teamspace)
        return primary.value.teamspace === teamspace ? context7Primary : `context7:${teamspace}`;
      if (
        !primary?.value.evidence?.metrics.some(
          ({ window }) => window.endsAt === null || Date.parse(window.endsAt) > cutoff,
        )
      )
        return `context7:${teamspace}`;
      if (primary.value.evidence.credentialId !== credentialId) return undefined;
      if (
        await this.records.write('allowances', context7Primary, primary.version, {
          ...primary.value,
          teamspace,
        })
      )
        return context7Primary;
    }
    return undefined;
  }

  private async verifyContext7(
    source: MeasuredSource,
    force: boolean,
  ): Promise<MeasuredSource | undefined> {
    const key = this.bindingKey(source);
    const cutoff = Date.now();
    const binding = await this.records.read<AccountBinding>('allowances', key);
    if (!force && binding && binding.value.expiresAt - 10 * minutes > cutoff)
      return { ...source, scope: binding.value.scope };
    const expire = async () => {
      if (binding)
        await this.records.write('allowances', key, binding.version, {
          ...binding.value,
          expiresAt: 0,
        });
      return undefined;
    };
    try {
      const teamspace = await context7Teamspace(source.credentials.context7ApiKey!);
      if (!teamspace) return expire();
      const measured = await source.collector.collect(source.credentials, cutoff);
      if (!measured) return expire();
      const scope = await this.context7Scope(teamspace, source.credentialId, cutoff);
      if (!scope) return undefined;
      const saved = await this.records.write('allowances', key, binding?.version ?? 0, {
        scope,
        expiresAt: measured.expiresAt,
      });
      if (!saved) return this.source(source.target);
      return { ...source, scope, measured };
    } catch (error) {
      if (error instanceof ProviderHttpError && (error.status === 401 || error.status === 403))
        return expire();
      return this.source(source.target);
    }
  }

  async refresh(force = false, only?: QuotaKey) {
    const targets = new Map<string, MeasuredSource>();
    const tried = new Set<string>();
    for (const { provider, capability } of this.collectors.list()) {
      if (only && (only.provider !== provider || only.capability !== capability)) continue;
      const accounts = only ? [only.account] : this.credentials.accounts(provider);
      for (const account of accounts) {
        const candidate = this.candidate({ provider, capability, account });
        if (!candidate || tried.has(candidate.credentialId)) continue;
        tried.add(candidate.credentialId);
        const source =
          provider === 'context7' ? await this.verifyContext7(candidate, force) : candidate;
        if (source && (!targets.has(source.scope) || source.measured))
          targets.set(source.scope, source);
      }
    }
    let refreshed = 0;
    for (const {
      collector,
      scope,
      credentials,
      credentialId,
      target,
      measured: prefetched,
    } of targets.values()) {
      const now = Date.now();
      const current = await this.records.read<AllowanceState>('allowances', scope);
      const legacy =
        current || target.provider === 'context7'
          ? undefined
          : await this.records.read<AllowanceState>('allowances', credentialId);
      const state = current?.value ?? legacy?.value ?? { debits: [] };
      if ((state.leaseUntil ?? 0) > now || (!force && (state.nextFetch ?? 0) > now)) continue;
      const lease = randomUUID();
      if (
        !(await this.records.write('allowances', scope, current?.version ?? 0, {
          ...state,
          lease,
          leaseUntil: now + minutes,
        }))
      )
        continue;
      let evidence: AllowanceEvidence | undefined;
      let failed = false;
      try {
        const result = prefetched ?? (await collector.collect(credentials, now));
        if (result) evidence = { ...result, scope, credentialId };
      } catch {
        failed = true;
      }
      for (let retry = 0; retry < 8; retry++) {
        const latest = await this.records.read<AllowanceState>('allowances', scope);
        if (!latest || latest.value.lease !== lease) break;
        const previous = latest.value.evidence;
        const replacement =
          failed || (evidence && previous && evidence.cutoff <= previous.cutoff)
            ? previous
            : evidence;
        const debits =
          previous && replacement && replacement !== previous
            ? reconcileDebits(previous, replacement, latest.value.debits)
            : latest.value.debits;
        const settled =
          previous && replacement && replacement !== previous
            ? settleWindows(previous, replacement, latest.value.settled)
            : latest.value.settled;
        // A total upstream increase does not prove which pending attempts it covers.
        const next = replacement
          ? { evidence: replacement, debits }
          : {
              evidence: previous && { ...previous, expiresAt: 0 },
              debits,
            };
        const baseline = { ...latest.value.baseline };
        const measured = evidence && replacement === evidence ? evidence : undefined;
        for (const metric of measured?.metrics ?? []) {
          if (baseline[metric.metric]?.endsAt !== metric.window.endsAt)
            baseline[metric.metric] = { endsAt: metric.window.endsAt, used: metric.used };
        }
        if (
          await this.records.write('allowances', scope, latest.version, {
            baseline,
            teamspace: latest.value.teamspace,
            settled,
            recentlyConfirmed: latest.value.recentlyConfirmed,
            ...next,
            blockedUntil: latest.value.blockedUntil,
            nextFetch: Math.min(
              Date.now() + (failed ? 10 : 20) * minutes,
              measured?.expiresAt ?? Number.POSITIVE_INFINITY,
            ),
          })
        ) {
          if (measured) {
            refreshed++;
            for (const metric of measured.metrics) {
              const settledMetric = settled?.[metric.metric];
              const confirmed =
                settledMetric && settledMetric.latest < now - 20 * minutes
                  ? settledMetric.confirmed
                  : 0;
              const expected = baseline[metric.metric]!.used + confirmed;
              if (confirmed && metric.window.kind !== 'rolling' && metric.used < expected)
                await reportQuotaDrift(this.records, target, scope, {
                  metric: metric.metric,
                  endsAt: metric.window.endsAt,
                  expected,
                  providerUsed: metric.used,
                  source: measured.source,
                }).catch(() => undefined);
            }
          }
          break;
        }
      }
    }
    return refreshed;
  }

  async read(scope: QuotaKey) {
    const source = await this.source(scope);
    const record = source
      ? await this.records.read<AllowanceState>('allowances', source.scope)
      : undefined;
    const state = record?.value;
    if (
      !state?.evidence ||
      !source ||
      !this.matches(source, state.evidence) ||
      !currentEvidence(state.evidence)
    )
      return undefined;
    const blocked = (state.blockedUntil ?? 0) > Date.now();
    return {
      evidence: state.evidence,
      metrics: state.evidence.metrics.map((metric) => ({
        ...metric,
        selfUsed: reserved(state, metric.metric),
        remaining: blocked ? 0 : remaining(state, metric),
      })),
    };
  }

  amounts(scope: QuotaKey) {
    // Upstash admits on bandwidth (its free plan's request limit); storage is a
    // gauge a single command does not consume.
    if (scope.provider === 'upstash') return { bandwidth: 1 } as Record<string, number>;
    if (scope.provider !== 'resend') return { requests: 1 } as Record<string, number>;
    const recipientList = this.credentials.get(
      scope.provider,
      scope.capability,
      scope.account,
    ).resendTo;
    const count = recipientList?.split(',').length ?? 0;
    return { 'email-daily': count, 'email-monthly': count };
  }

  async reserve(scope: QuotaKey, id: string, amounts: Record<string, number>) {
    const source = await this.source(scope);
    if (!source) return false;
    for (let retry = 0; retry < 12; retry++) {
      const row = await this.records.read<AllowanceState>('allowances', source.scope);
      const state = row?.value;
      if (
        !row ||
        !state?.evidence ||
        !this.matches(source, state.evidence) ||
        !currentEvidence(state.evidence) ||
        (state.blockedUntil ?? 0) > Date.now()
      )
        return false;
      if (
        id.length > 160 ||
        state.debits.length >= 128 ||
        state.recentlyConfirmed?.includes(id) ||
        state.debits.some((item) => item.id === id)
      )
        return false;
      const metrics = state.evidence.metrics;
      if (
        Object.keys(amounts).length !== metrics.length ||
        metrics.some(
          (metric) =>
            !Number.isSafeInteger(amounts[metric.metric]) ||
            amounts[metric.metric]! <= 0 ||
            amounts[metric.metric]! > remaining(state, metric),
        )
      )
        return false;
      if (
        await this.records.write('allowances', source.scope, row.version, {
          ...state,
          debits: [...state.debits, { id, acceptedAt: Date.now(), amounts }],
        })
      )
        return true;
    }
    return false;
  }

  async confirm(scope: QuotaKey, id: string, actual?: number) {
    const source = await this.source(scope, true);
    if (!source) return;
    for (let retry = 0; retry < 8; retry++) {
      const row = await this.records.read<AllowanceState>('allowances', source.scope);
      const debit = row?.value.debits.find((item) => item.id === id && !item.confirmedAt);
      if (!row || !debit || !row.value.evidence) return;
      const now = Date.now();
      const settled = { ...row.value.settled };
      const rolling: Record<string, number> = {};
      for (const [name, amount] of Object.entries(debit.amounts)) {
        const metric = row.value.evidence.metrics.find((metric) => metric.metric === name);
        if (metric?.window?.kind === 'rolling') {
          rolling[name] = amount;
          continue;
        }
        // Firecrawl returns actual credits. Keep the full hold when its receipt did not include them.
        const confirmed =
          scope.provider !== 'firecrawl'
            ? amount
            : typeof actual === 'number' && Number.isSafeInteger(actual) && actual >= 0
              ? actual
              : 0;
        const held =
          scope.provider === 'firecrawl' &&
          typeof actual === 'number' &&
          Number.isSafeInteger(actual) &&
          actual >= 0
            ? actual
            : amount;
        const previous = settled[name];
        settled[name] = {
          held: (previous?.held ?? 0) + held,
          confirmed: (previous?.confirmed ?? 0) + confirmed,
          latest: now,
        };
      }
      const debits = row.value.debits.filter((item) => item.id !== id);
      if (Object.keys(rolling).length)
        debits.push({ ...debit, confirmedAt: now, amounts: rolling });
      if (
        await this.records.write('allowances', source.scope, row.version, {
          ...row.value,
          debits,
          settled,
          recentlyConfirmed: [...(row.value.recentlyConfirmed ?? []).slice(-95), id],
        })
      )
        return;
    }
  }

  async release(scope: QuotaKey, id: string) {
    const source = await this.source(scope, true);
    if (!source) return;
    for (let retry = 0; retry < 8; retry++) {
      const row = await this.records.read<AllowanceState>('allowances', source.scope);
      if (!row || !row.value.debits.some((debit) => debit.id === id)) return;
      if (
        await this.records.write('allowances', source.scope, row.version, {
          ...row.value,
          debits: row.value.debits.filter((debit) => debit.id !== id),
        })
      )
        return;
    }
  }

  async exhaust(scope: QuotaKey) {
    const source = await this.source(scope, true);
    if (!source) return;
    for (let retry = 0; retry < 8; retry++) {
      const row = await this.records.read<AllowanceState>('allowances', source.scope);
      if (!row) return;
      if (
        await this.records.write('allowances', source.scope, row.version, {
          ...row.value,
          nextFetch: 0,
          blockedUntil: Date.now() + 15 * minutes,
        })
      )
        return;
    }
  }
}
