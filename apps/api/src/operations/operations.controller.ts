import {
  BadRequestException,
  Controller,
  Get,
  Header,
  Headers,
  Inject,
  Query,
  UnauthorizedException,
} from '@nestjs/common';
import type {
  AnalyticsReport,
  HealthSignal,
  InventoryQuery,
  QuotaObservation,
  SystemDiagnostics,
} from '@ostia/contracts';
import { CredentialAdapters } from '../credentials/credential-adapters';
import { CredentialChecks } from '../credentials/credential-checks';
import { DEFAULT_ACCOUNT, isAccountName } from '../credentials/credentials';
import { getHostedState, type HostedDecisions } from '../hosted-state';
import { isCapability, type Capability } from '../providers/capability';
import { PROVIDERS } from '../providers/provider-catalog';
import { isActiveProviderName, type ProviderName } from '../providers/provider';
import { proxyStatusRequest, type ProxyStatus } from '../proxy/proxy-status';
import { parseQuotaLimits, quotaLimit } from '../quotas/quota-config';
import { DEFAULT_QUOTA_WINDOW_MS, QuotaCounter, quotaKey } from '../quotas/quota-counter';
import { QuotaTracker } from '../quotas/quota-tracker';
import { QuotaReportService, toReport } from '../quotas/quota-report';
import { Router } from '../routing/router';
import { chartReasonFor, coverageFor, decorateScopes, summarize } from './analytics-coverage';
import { DecisionLog } from '../routing/decision-log';
import { timingSafeEqual } from 'node:crypto';
import { QuotaSampler } from './quota-sampler';
import { Observations } from './observations';

@Controller()
export class OperationsController {
  constructor(
    private readonly observations: Observations,
    private readonly sampler: QuotaSampler,
    private readonly tracker: QuotaTracker,
    private readonly counter: QuotaCounter,
    @Inject(DecisionLog) private readonly decisions: DecisionLog | HostedDecisions,
    private readonly credentials: CredentialAdapters,
    private readonly reports: QuotaReportService,
    private readonly router: Router,
    private readonly credentialChecks: CredentialChecks,
  ) {}

  @Get('quota-observations')
  async quotaObservations(@Query() query: InventoryQuery) {
    const { provider, capability, account = DEFAULT_ACCOUNT } = query;
    if (
      !isActiveProviderName(provider) ||
      typeof capability !== 'string' ||
      !isCapability(capability) ||
      !isAccountName(account) ||
      !this.credentials.accounts(provider).includes(account) ||
      !PROVIDERS.some((item) => item.name === provider && item.capabilities.includes(capability))
    ) {
      throw new BadRequestException(
        'Choose a provider, account and capability supported by Control',
      );
    }
    const hosted = getHostedState();
    const snapshot = await this.tracker.snapshot(provider, capability, account);
    const observedAt = new Date().toISOString();
    const startedAt = hosted ? await hosted.window() : this.counter.windowStartedAt().getTime();
    const history = await this.observations.history({
      provider,
      account,
      capability,
      to: observedAt,
      from: new Date(Date.parse(observedAt) - 30 * 86_400_000).toISOString(),
    });
    const [eligibility, collector] = await Promise.all([
      this.router.scopeEligibility([snapshot]),
      this.observations.collector(),
    ]);
    const [report] = decorateScopes(
      [
        {
          ...toReport(snapshot),
          observedAt: snapshot.measurement?.observedAt ?? observedAt,
          source:
            snapshot.measurement?.source ?? this.tracker.source(provider, capability, account),
        },
      ],
      { collector, eligibility },
    );
    return {
      report,
      resetsAt: snapshot.measurement
        ? snapshot.measurement.resetsAt
        : new Date(startedAt + DEFAULT_QUOTA_WINDOW_MS).toISOString(),
      history,
    };
  }

  @Get('analytics')
  async analytics(
    @Query() query: InventoryQuery & { from?: string; to?: string },
  ): Promise<AnalyticsReport> {
    const { provider, capability, account } = query;
    if (
      (provider !== undefined && !isActiveProviderName(provider)) ||
      (capability !== undefined && !isCapability(capability)) ||
      (account !== undefined &&
        (!isAccountName(account) ||
          !provider ||
          !this.credentials.accounts(provider).includes(account)))
    )
      throw new BadRequestException('Choose a supported analytics scope');
    const to = query.to === undefined ? Date.now() : Date.parse(query.to);
    const from = query.from === undefined ? to - 7 * 86_400_000 : Date.parse(query.from);
    if (!Number.isFinite(to) || !Number.isFinite(from) || from > to || to - from > 30 * 86_400_000)
      throw new BadRequestException('Choose an analytics window of up to 30 days');
    const range = { from: new Date(from).toISOString(), to: new Date(to).toISOString() };
    const [observations, reports, collector] = await Promise.all([
      this.observations.history({ provider, capability, account, ...range }),
      this.reports.report(capability),
      this.observations.collector(),
    ]);
    const scopes = reports.filter(
      (row) =>
        (!provider || row.provider === provider) &&
        (!account || row.account === account) &&
        PROVIDERS.some(
          (item) => item.name === row.provider && item.capabilities.includes(row.capability),
        ),
    );
    const eligibility = await this.router.scopeEligibility(scopes);
    const decorated = decorateScopes(scopes, { collector, eligibility });
    const groups = new Map<string, QuotaObservation[]>();
    for (const { provider, capability, account, ...sample } of observations) {
      if (sample.observedAt < range.from || sample.observedAt > range.to) continue;
      const key = quotaKey(provider as ProviderName, capability as Capability, account);
      const series = groups.get(key);
      if (series) series.push(sample);
      else groups.set(key, [sample]);
    }
    const series = decorated.map((scope) => {
      const key = quotaKey(scope.provider, scope.capability, scope.account);
      const samples = groups.get(key) ?? [];
      const route = eligibility.get(key) ?? { configured: false, eligibility: [] };
      return {
        scope,
        samples,
        coverage: coverageFor({ scope, samples, collector, route }),
      };
    });
    return {
      ...range,
      collector,
      summary: summarize(series),
      chartReason: chartReasonFor(series, collector),
      series,
    };
  }

  @Get('sample-quotas')
  @Header('Cache-Control', 'private, no-store')
  async sampleQuotas(@Headers('authorization') authorization?: string) {
    this.requireCron(authorization);
    return { sampled: await this.sampler.capture() };
  }

  @Get('sample-credentials')
  @Header('Cache-Control', 'private, no-store')
  async sampleCredentials(@Headers('authorization') authorization?: string) {
    this.requireCron(authorization);
    return { checked: await this.credentialChecks.daily() };
  }

  private requireCron(authorization?: string) {
    const secret = process.env.CRON_SECRET;
    const provided = Buffer.from(authorization ?? '');
    const expected = Buffer.from(`Bearer ${secret ?? ''}`);
    if (!secret || provided.length !== expected.length || !timingSafeEqual(provided, expected))
      throw new UnauthorizedException('An authorized scheduler is required');
  }

  @Get('diagnostics')
  async diagnostics(): Promise<SystemDiagnostics> {
    const [state, [proxy, upstream]] = await Promise.all([this.checkState(), checkProxy()]);
    const current = [
      signal('api', 'operational', 'The Control API answered this check.'),
      state,
      proxy,
      upstream,
    ];
    const history = await this.observations.health(current).catch(() => []);
    return { current, history };
  }

  @Get('control-changes')
  changes() {
    const limits = parseQuotaLimits(process.env.CONTROL_QUOTAS);
    return this.observations.changes(
      PROVIDERS.filter(({ name }) => isActiveProviderName(name)).flatMap(({ name, capabilities }) =>
        capabilities.map((capability) => {
          const limit = quotaLimit(limits, name, capability);
          return {
            subject: `${name} / ${capability}`,
            limit: limit === undefined ? null : String(limit),
          };
        }),
      ),
    );
  }

  private async checkState(): Promise<HealthSignal> {
    const hosted = getHostedState();
    try {
      if (hosted) await hosted.call('ping');
      else await this.decisions.list(1);
      return signal(
        'state',
        'operational',
        hosted ? 'Cloudflare D1 responded.' : 'Local SQLite responded.',
      );
    } catch {
      return signal('state', 'unavailable', 'Control could not read its durable state.');
    }
  }
}

function signal(
  component: HealthSignal['component'],
  status: HealthSignal['status'],
  summary: string,
  checkedAt = new Date().toISOString(),
): HealthSignal {
  return { component, status, summary, checkedAt };
}

async function checkProxy(): Promise<[HealthSignal, HealthSignal]> {
  try {
    const { url, headers } = proxyStatusRequest();
    url.searchParams.set('probe', '1');
    const response = await fetch(url, {
      headers,
      signal: AbortSignal.timeout(4000),
      redirect: 'error',
    });
    if (!response.ok) {
      return [
        signal('proxy', 'unavailable', `Proxy status returned HTTP ${response.status}.`),
        signal('upstream', 'unknown', 'The proxy could not report upstream reachability.'),
      ];
    }
    const status = (await response.json()) as ProxyStatus;
    if (typeof status.activeConnections !== 'number') throw new Error('Invalid proxy response');
    return [
      signal(
        'proxy',
        status.lastError ? 'degraded' : 'operational',
        status.lastError
          ? 'Proxy metrics responded and include a relay error.'
          : 'Proxy metrics responded.',
      ),
      status.upstream
        ? signal(
            'upstream',
            status.upstream.reachable ? 'operational' : 'unavailable',
            status.upstream.reachable
              ? 'MySQL accepted a TCP connection from the proxy.'
              : 'The proxy could not open a TCP connection to MySQL.',
            status.upstream.checkedAt,
          )
        : signal('upstream', 'unknown', 'The proxy has not reported an upstream TCP check.'),
    ];
  } catch {
    return [
      signal('proxy', 'unavailable', 'The proxy status endpoint did not respond.'),
      signal('upstream', 'unknown', 'The proxy could not report upstream reachability.'),
    ];
  }
}
