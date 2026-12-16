import { Inject, Injectable, Optional } from '@nestjs/common';
import type {
  ActRouteResult,
  NotifyResult,
  ProvisionRouteResult,
  RouteEligibility,
  RoutingCandidateStatus,
  RoutingPreview,
  RoutingReadiness,
  RoutingScope,
  ScopeReason,
} from '@ostia/contracts';
import { randomUUID } from 'node:crypto';
import { NotificationAdapters } from '../notifications/notification-adapters';
import type { Notification } from '../notifications/notification';
import type { AccountName } from '../credentials/credentials';
import { CredentialChecks } from '../credentials/credential-checks';
import { CAPABILITIES, type Capability } from '../providers/capability';
import { CapabilityAdapterRegistry } from '../providers/capability-adapter-registry';
import type {
  ActInput,
  ActResult,
  ProvisionInput,
  ProvisionResult,
} from '../providers/capability-adapter';
import type { ProviderName } from '../providers/provider';
import { isFreeExhausted } from '../quotas/free-allowance.guard';
import { QuotaTracker } from '../quotas/quota-tracker';
import { quotaKey } from '../quotas/quota-counter';
import type { QuotaSnapshot } from '../quotas/quota';
import { getHostedState, type HostedDecisions, type HostedRoutingPin } from '../hosted-state';
import { DecisionLog } from './decision-log';
import type { RoutingDecision, RoutingReason } from './routing-decision';
import { RoutingPin } from './routing-pin';

// The routed answers are part of the shared HTTP contract.
export type { ActRouteResult, ProvisionRouteResult };
export type RouteResult = NotifyResult;

/** What Analytics needs to know about one Account scope's route options. */
export type ScopeEligibility = {
  readonly configured: boolean;
  readonly eligibility: RouteEligibility[];
};

/** A Provider Account the router can consider for one Capability. */
export type Candidate = QuotaSnapshot & {
  /** Whether the Account has a configured adapter for the Capability. */
  readonly configured: boolean;
  readonly supported: boolean;
};

/** What one routed attempt executes. */
type Operation<D> = {
  /** Run the operation for one Account; rejects with the Provider's error. */
  readonly run: (
    provider: ProviderName,
    account: AccountName,
  ) => Promise<{ delivery?: string; detail?: D }>;
  readonly cost?: (provider: ProviderName) => Record<string, number> | undefined;
  readonly allowed?: (provider: ProviderName, account: AccountName) => boolean;
  /** The failure message when no candidate is eligible. */
  readonly noneDetail: string;
};

/** One recorded attempt with its delivery id and operation detail. */
type RequestTrace = { requestId: string; operation: RoutingScope['operation'] };
type Routed<D> = Omit<RoutingDecision, 'detail'> & {
  readonly delivery: string | null;
  /** The operation's detail on success; the failure message otherwise. */
  readonly detail: D | string | null;
};

/**
 * Picks a Provider for one request and records every attempt.
 *
 * Order (ADR 0007): a Pinned request wins, then the routing pin, otherwise
 * the configured Provider with the highest Quota headroom percentage; ties go
 * round-robin from the last choice. A Provider whose quota is unknown or
 * exhausted is skipped, and when none remains the request fails instead of
 * guessing. A send that fails on quota marks the Provider exhausted and falls
 * back to the next candidate; each attempt is a recorded Routing decision.
 */
@Injectable()
export class Router {
  private rotation = 0;

  constructor(
    private readonly quotas: QuotaTracker,
    private readonly adapters: NotificationAdapters,
    @Inject(DecisionLog) private readonly decisions: DecisionLog | HostedDecisions,
    @Optional()
    @Inject(RoutingPin)
    private readonly pin?: RoutingPin | HostedRoutingPin,
    @Optional() private readonly registry?: CapabilityAdapterRegistry,
    @Optional() private readonly credentialChecks?: CredentialChecks,
  ) {}

  async notify(
    notification: Notification,
    pinned?: ProviderName,
    account?: AccountName,
    allowed?: Operation<unknown>['allowed'],
  ): Promise<RouteResult> {
    const capability: Capability = 'notifications';
    const routed = await this.route(
      { operation: 'notify', capability, provider: pinned, account },
      {
        allowed,
        run: async (provider, at) => {
          const adapter = this.adapters.find(provider);
          if (!adapter) throw new Error(`No notification adapter for "${provider}"`);
          const { delivery } = await adapter.send(notification, at);
          return { delivery };
        },
        noneDetail: `No Provider has quota headroom for "${capability}"`,
      },
    );
    const { detail, delivery, ...decision } = routed;
    return { ...decision, detail: typeof detail === 'string' ? detail : null, delivery };
  }

  /**
   * Runs one Act depth for a Capability through the same routing order.
   *
   * The adapter comes from the Capability adapter registry, and only adapters
   * with an Act depth are candidates; a pinned Provider without one fails its
   * decision instead of pretending to run. Every decision is recorded in the
   * decision log with the requested Capability.
   */
  async act(
    capability: Capability,
    input: ActInput,
    pinned?: ProviderName,
    account?: AccountName,
    allowed?: Operation<unknown>['allowed'],
  ): Promise<ActRouteResult> {
    const registry = this.registry;
    return this.route(
      { operation: 'act', capability, provider: pinned, account },
      {
        allowed,
        cost: (provider) => registry?.find(provider, capability)?.quotaCost?.(input),
        run: async (provider, at) => {
          const adapter = registry?.find(provider, capability);
          if (!adapter) throw new Error(`No adapter for "${provider}" serves "${capability}"`);
          if (!adapter.act) {
            throw new Error(`"${provider}" has no act depth for "${capability}"`);
          }
          const result: ActResult = await adapter.act(input, at);
          return {
            ...(result.delivery === undefined ? {} : { delivery: result.delivery }),
            ...(result.detail === undefined ? {} : { detail: result.detail }),
          };
        },
        noneDetail: `No Provider with an act depth has quota headroom for "${capability}"`,
      },
    );
  }

  /**
   * Runs one Provision depth for a Capability through the same routing order.
   *
   * Only adapters with a Provision depth are candidates, so an inventory-only
   * adapter is never chosen to create or destroy a resource; a pinned Provider
   * without one fails its decision instead of pretending to run. Every
   * decision is recorded in the decision log with the requested Capability.
   */
  async provision(
    capability: Capability,
    input: ProvisionInput,
    pinned?: ProviderName,
    account?: AccountName,
    beforeWrite?: () => Promise<void>,
    allowed?: Operation<unknown>['allowed'],
  ): Promise<ProvisionRouteResult> {
    const registry = this.registry;
    return this.route(
      { operation: input.action, capability, provider: pinned, account, kind: input.kind },
      {
        allowed,
        run: async (provider, at) => {
          const adapter = registry?.find(provider, capability);
          if (!adapter) throw new Error(`No adapter for "${provider}" serves "${capability}"`);
          if (!adapter.provision) {
            throw new Error(`"${provider}" has no provision depth for "${capability}"`);
          }
          await beforeWrite?.();
          const result: ProvisionResult = await adapter.provision(input, at);
          return { detail: result };
        },
        noneDetail: `No Provider with a provision depth has quota headroom for "${capability}"`,
      },
    );
  }

  /** Simulate the next route using the current rotation, without advancing it. */
  async preview(scope: RoutingScope): Promise<RoutingPreview> {
    const plan = await this.plan(scope, false);
    const blockedByAllowance = scope.operation !== 'destroy' && isFreeExhausted(plan.all);
    const classify = (candidate: Candidate): RoutingCandidateStatus => {
      if (!candidate.supported) return 'unsupported';
      if (scope.account !== undefined && candidate.account !== scope.account)
        return 'outside-account';
      if (plan.target && plan.target !== candidate.provider) return 'outside-pin';
      if (!candidate.configured) return 'not-configured';
      if (blockedByAllowance) return 'blocked';
      if (candidate === plan.selected) return 'selected';
      if (plan.fallbacks.includes(candidate)) return 'fallback';
      if (candidate.headroomPercent === null) return 'unknown-quota';
      if (candidate.headroomPercent <= 0) return 'exhausted';
      return 'pinned-alternative';
    };
    const first = [plan.selected, ...plan.fallbacks].filter((item) => item !== undefined);
    return {
      mode: scope.provider ? 'request-pin' : plan.target ? 'global-pin' : 'automatic',
      target: plan.target ?? null,
      blockedByAllowance,
      candidates: [...first, ...plan.all.filter((item) => !first.includes(item))]
        .filter(
          (item) =>
            this.registry?.find(item.provider, scope.capability) ||
            item.supported ||
            plan.target === item.provider,
        )
        .map((candidate) => ({
          provider: candidate.provider,
          account: candidate.account,
          headroomPercent: candidate.headroomPercent,
          status: classify(candidate),
        })),
    };
  }

  /**
   * Per-operation eligibility for a set of Account scopes: the same support,
   * pin and free-allowance rules routing applies, read once without advancing
   * the rotation. Analytics asks for every displayed scope in one request.
   */
  async scopeEligibility(
    reports: readonly QuotaSnapshot[],
  ): Promise<Map<string, ScopeEligibility>> {
    const pin = (await this.pin?.get()) ?? null;
    const exhausted = new Map<Capability, boolean>();
    for (const capability of new Set(reports.map((row) => row.capability))) {
      exhausted.set(
        capability,
        isFreeExhausted(reports.filter((row) => row.capability === capability)),
      );
    }
    const result = new Map<string, ScopeEligibility>();
    for (const scope of reports) {
      const { provider, capability, account, headroomPercent } = scope;
      const adapter = this.registry?.find(provider, capability);
      const notification =
        capability === 'notifications' ? this.adapters.find(provider) : undefined;
      const operations: RoutingScope['operation'][] = [];
      if (notification) operations.push('notify');
      if (adapter?.act) operations.push('act');
      if (adapter?.provision) operations.push('create', 'destroy');
      const configured = notification
        ? notification.isConfigured(account)
        : (adapter?.isConfigured?.(account) ?? true);
      const guard = exhausted.get(capability) ?? false;
      const eligibility = operations.map((operation): RouteEligibility => {
        const provision = operation === 'create' || operation === 'destroy';
        const operationConfigured =
          configured && (!provision || adapter?.provisionConfigured?.(account) !== false);
        const eligible =
          operationConfigured &&
          (operation === 'destroy' ||
            (!guard && headroomPercent !== null && headroomPercent > 0)) &&
          (pin === null || pin === provider);
        let reason: ScopeReason;
        if (!operationConfigured) reason = 'no-credentials';
        else if (pin !== null && pin !== provider) reason = 'outside-pin';
        else if (operation === 'destroy') reason = 'ready';
        else if (guard) reason = 'free-allowance-guard';
        else if (headroomPercent === null) reason = 'no-verified-allowance';
        else if (headroomPercent <= 0) reason = 'allowance-exhausted';
        else reason = 'ready';
        return { operation, eligible, reason };
      });
      result.set(quotaKey(provider, capability, account), { configured, eligibility });
    }
    return result;
  }

  async readiness(): Promise<RoutingReadiness[]> {
    const pin = (await this.pin?.get()) ?? null;
    const registered = this.registry?.list() ?? [];
    const operations = CAPABILITIES.flatMap((capability) => {
      const methods: RoutingReadiness['operation'][] = [];
      if (capability === 'notifications') methods.push('notify');
      else if (registered.some((adapter) => adapter.capability === capability && adapter.act))
        methods.push('act');
      if (registered.some((adapter) => adapter.capability === capability && adapter.provision))
        methods.push('create');
      return methods.length ? [{ capability, methods }] : [];
    });
    const snapshotsByCapability = new Map<Capability, QuotaSnapshot[]>();
    for (const snapshot of await this.quotas.snapshotsFor(
      operations.map(({ capability }) => capability),
    )) {
      const entries = snapshotsByCapability.get(snapshot.capability);
      if (entries) entries.push(snapshot);
      else snapshotsByCapability.set(snapshot.capability, [snapshot]);
    }
    const reports = await Promise.all(
      operations.map(async ({ capability, methods }) => {
        const snapshots = snapshotsByCapability.get(capability) ?? [];
        const blockedByAllowance = isFreeExhausted(snapshots);
        return Promise.all(
          methods.map(async (operation) => {
            const { all, selected, fallbacks } = await this.plan({ operation, capability }, false, {
              pin,
              snapshots,
            });
            const alternative = pin
              ? all.find(
                  (item) =>
                    item.provider !== pin &&
                    item.configured &&
                    item.headroomPercent !== null &&
                    item.headroomPercent > 0,
                )
              : undefined;
            return {
              operation,
              capability,
              pin,
              blockedByAllowance,
              ready: !!selected && !blockedByAllowance,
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
              candidates: all
                .filter((item) => item.supported)
                .map((item) => ({
                  provider: item.provider,
                  account: item.account,
                  headroomPercent: item.headroomPercent,
                  reason: this.candidateReason(item, selected, fallbacks, pin, blockedByAllowance),
                })),
            };
          }),
        );
      }),
    );
    return reports.flat();
  }

  /**
   * Why one candidate is or is not usable, in the shared `ScopeReason`
   * vocabulary Overview and Analytics both render. Order follows the router's
   * gates: support, pin, credentials, allowance guard, then allowance.
   */
  private candidateReason(
    candidate: Candidate,
    selected: Candidate | undefined,
    fallbacks: Candidate[],
    pin: ProviderName | null,
    blockedByAllowance: boolean,
  ): ScopeReason {
    if (!candidate.supported) return 'operation-unsupported';
    if (pin !== null && candidate.provider !== pin) return 'outside-pin';
    if (!candidate.configured) return 'no-credentials';
    if (blockedByAllowance) return 'free-allowance-guard';
    if (candidate === selected || fallbacks.includes(candidate)) return 'ready';
    if (candidate.headroomPercent === null) return 'no-verified-allowance';
    if (candidate.headroomPercent <= 0) return 'allowance-exhausted';
    return 'ready';
  }

  private async plan(
    scope: RoutingScope,
    advance: boolean,
    known?: {
      pin: ProviderName | null;
      snapshots: QuotaSnapshot[];
    },
    allowed?: Operation<unknown>['allowed'],
  ) {
    const target = scope.provider ?? (known ? known.pin : await this.pin?.get()) ?? undefined;
    const snapshots = known?.snapshots ?? (await this.quotas.snapshots(scope.capability));
    const all = snapshots
      .filter((row) => !allowed || allowed(row.provider, row.account))
      .map((snapshot): Candidate => {
        const supported = this.supports(snapshot.provider, scope);
        const provision = scope.operation === 'create' || scope.operation === 'destroy';
        const adapter = this.registry?.find(snapshot.provider, scope.capability);
        const configured =
          supported &&
          (!provision || (adapter?.provisionConfigured?.(snapshot.account) ?? true)) &&
          (scope.operation === 'notify'
            ? (this.adapters.find(snapshot.provider)?.isConfigured(snapshot.account) ?? false)
            : (this.registry
                ?.find(snapshot.provider, scope.capability)
                ?.isConfigured?.(snapshot.account) ?? true));
        return { ...snapshot, configured, supported };
      });
    const scoped = all.filter(
      ({ account, provider }) =>
        (scope.account === undefined || account === scope.account) &&
        (!target || provider === target),
    );
    const ordered = await this.order(scoped, advance, scope.operation === 'destroy');
    return {
      target,
      all,
      selected: ordered[0],
      fallbacks:
        scope.account !== undefined || scope.operation === 'destroy' ? [] : ordered.slice(1),
    };
  }

  private supports(provider: ProviderName, scope: RoutingScope): boolean {
    if (scope.operation === 'notify') return this.adapters.find(provider) !== undefined;
    const adapter = this.registry?.find(provider, scope.capability);
    if (scope.operation === 'act') return adapter?.act !== undefined;
    return (
      !!adapter?.provision &&
      (!scope.kind ||
        !adapter.provisionKinds ||
        adapter.provisionKinds.some(({ kind }) => kind === scope.kind))
    );
  }

  private async route<D>(scope: RoutingScope, operation: Operation<D>): Promise<Routed<D>> {
    const { capability, account } = scope;
    const trace = { requestId: randomUUID(), operation: scope.operation };
    const { target, all, selected, fallbacks } = await this.plan(
      scope,
      true,
      undefined,
      operation.allowed,
    );
    if (!selected) {
      const where = account === undefined ? '' : ` for account "${account}"`;
      const targetQuota = all.find(
        (candidate) =>
          candidate.provider === target && (account === undefined || candidate.account === account),
      );
      return this.record({
        ...trace,
        final: true,
        provider: target ?? null,
        account: account ?? null,
        capability,
        reason: target ? 'pinned' : 'highest-headroom',
        headroomPercent: targetQuota?.headroomPercent ?? null,
        outcome: 'failed',
        detail: targetQuota?.configured
          ? `"${target}" has no verified quota headroom${where} for "${capability}"`
          : target
            ? `"${target}" is not configured${where} for "${capability}"`
            : operation.noneDetail,
      });
    }
    return this.attempt(
      capability,
      operation,
      selected,
      target ? 'pinned' : 'highest-headroom',
      fallbacks,
      trace,
      target !== undefined || operation.allowed !== undefined,
    );
  }

  /**
   * Tries one candidate, then the remaining ones in order.
   *
   * A quota or unconfigured failure moves on to the next candidate with the
   * reason `fallback`; any other failure ends the request.
   */
  private async attempt<D>(
    capability: Capability,
    operation: Operation<D>,
    candidate: Candidate,
    reason: RoutingReason,
    remaining: Candidate[],
    trace: RequestTrace,
    strictRetry: boolean,
  ): Promise<Routed<D>> {
    const attemptId = `${trace.requestId}:${candidate.provider}:${candidate.account}`;
    if (
      trace.operation !== 'destroy' &&
      !(await this.quotas.admit(candidate, attemptId, operation.cost?.(candidate.provider)))
    ) {
      const failed = await this.record({
        ...trace,
        final: remaining.length === 0,
        provider: candidate.provider,
        account: candidate.account,
        capability,
        reason,
        headroomPercent: 0,
        outcome: 'failed',
        detail: 'No quota headroom remains',
      });
      const [next, ...rest] = remaining;
      return next
        ? this.attempt(capability, operation, next, 'fallback', rest, trace, strictRetry)
        : failed;
    }
    let result: Awaited<ReturnType<Operation<D>['run']>>;
    const access = this.credentialChecks?.tryCapture({
      provider: candidate.provider,
      account: candidate.account,
      capability,
    });
    try {
      result = await operation.run(candidate.provider, candidate.account);
    } catch (error) {
      if (access)
        await this.credentialChecks
          ?.observeRejection(access, error, `the ${trace.operation} operation`)
          .catch(() => undefined);
      const message = error instanceof Error ? error.message : String(error);
      const unconfigured = isUnconfiguredError(message);
      const status = (error as { status?: number } | null)?.status;
      const quotaRejected = strictRetry ? status === 402 || status === 429 : isQuotaError(error);
      const retryable = quotaRejected || (!strictRetry && unconfigured);
      if (status === 402 || status === 429 || (!strictRetry && unconfigured))
        await this.quotas.release(candidate, attemptId);
      if (quotaRejected) {
        await this.quotas.markExhausted(candidate.provider, capability, candidate.account);
      }

      const failed = await this.record({
        ...trace,
        final: !retryable || remaining.length === 0,
        provider: candidate.provider,
        account: candidate.account,
        capability,
        reason,
        headroomPercent: candidate.headroomPercent,
        outcome: 'failed',
        detail: message,
      });
      const [next, ...rest] = remaining;
      if (!retryable || !next) return failed;
      return this.attempt(capability, operation, next, 'fallback', rest, trace, strictRetry);
    }
    if (trace.operation !== 'destroy') {
      this.quotas.recordUse(candidate.provider, capability, candidate.account);
      const detail = result.detail;
      const credits =
        trace.operation === 'act' &&
        candidate.provider === 'firecrawl' &&
        detail &&
        typeof detail === 'object' &&
        'creditsUsed' in detail &&
        typeof detail.creditsUsed === 'number'
          ? detail.creditsUsed
          : undefined;
      await this.quotas.confirm(candidate, attemptId, credits).catch(() => undefined);
    }
    const recorded = await this.record({
      ...trace,
      final: true,
      provider: candidate.provider,
      account: candidate.account,
      capability,
      reason,
      headroomPercent: candidate.headroomPercent,
      outcome: 'sent',
      detail: null,
      delivery: result.delivery,
    });
    return { ...recorded, detail: result.detail ?? null };
  }

  private async record(
    decision: Omit<RoutingDecision, 'id' | 'createdAt'> & {
      delivery?: string | null;
    },
  ): Promise<RouteResult> {
    const { delivery = null, ...stored } = decision;
    const recorded = await this.decisions.append(stored);
    return { ...recorded, delivery };
  }

  /** Sort the candidates by allowance, rotating only equal best candidates. */
  private async order(
    candidates: Candidate[],
    advance: boolean,
    allowExhausted: boolean,
  ): Promise<Candidate[]> {
    const eligible = candidates.filter(
      (candidate) =>
        candidate.configured &&
        (allowExhausted || (candidate.headroomPercent !== null && candidate.headroomPercent > 0)),
    );
    if (eligible.length === 0) return [];

    const sorted = [...eligible].sort(
      (a, b) => (b.headroomPercent ?? 0) - (a.headroomPercent ?? 0),
    );
    const best = sorted[0].headroomPercent;
    const tied = sorted.filter((candidate) => candidate.headroomPercent === best);
    // A hosted deployment shares the rotation across instances; otherwise
    // this process keeps its own counter.
    const state = getHostedState();
    const remoteRotation = await (advance ? state?.rotation() : state?.peekRotation());
    const rotation = remoteRotation ?? (advance ? this.rotation++ : this.rotation);
    const rotated = tied.map((_, index) => tied[(index + rotation) % tied.length]);
    return [...rotated, ...sorted.filter((candidate) => candidate.headroomPercent !== best)];
  }
}

/**
 * A Provider answered "too many requests", "quota exceeded" or "payment
 * required" - on a free tier an exhausted allowance is all three.
 */
export function isQuotaError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { status, message } = error as { status?: number; message?: string };
  return (
    status === 429 ||
    status === 402 ||
    /quota|rate limit|too many requests|insufficient credits/iu.test(message ?? '')
  );
}

function isUnconfiguredError(message: string): boolean {
  return /not configured/iu.test(message);
}
