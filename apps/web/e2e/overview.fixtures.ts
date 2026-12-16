import type {
  PinState,
  ProviderInventoryEntry,
  QuotaReport,
  RoutingDecision,
  RoutingReadiness,
} from '@ostia/contracts';

/** The proxy payload served by the control API's GET /proxy/status. */
export type ProxyFixture = {
  activeConnections: number;
  totalConnections: number;
  bytesFromClient: number;
  bytesToClient: number;
  lastError: string | null;
  target: string | null;
  uptimeSeconds: number;
};

export type OverviewFixture = {
  providers: ProviderInventoryEntry[];
  quotas: QuotaReport[];
  decisions: RoutingDecision[];
  pin: PinState;
  readiness: RoutingReadiness[];
  proxy: ProxyFixture | null;
};

const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();

/** One measured quota report; null allowance becomes the API's unknown shape. */
function quota(
  provider: QuotaReport['provider'],
  capability: QuotaReport['capability'],
  headroomPercent: number | null,
  usage: { limit: number; used: number; remaining: number } | null,
  account = 'default',
): QuotaReport {
  return {
    provider,
    account,
    capability,
    headroomPercent,
    usage,
    headroom: headroomPercent ?? 0,
    unknown: headroomPercent === null,
    source: headroomPercent === null ? null : 'config',
    observedAt: at(20),
  };
}

function decision(
  id: number,
  provider: RoutingDecision['provider'],
  capability: RoutingDecision['capability'],
  reason: RoutingDecision['reason'],
  outcome: RoutingDecision['outcome'],
  minutesAgo: number,
  detail: string | null = null,
): RoutingDecision {
  return {
    id,
    provider,
    account: provider ? 'default' : null,
    capability,
    reason,
    headroomPercent: outcome === 'sent' ? 42 : null,
    outcome,
    detail,
    createdAt: at(minutesAgo),
    requestId: `req-${id}`,
    operation: 'notify',
    final: true,
  };
}

/**
 * The mixed state the Overview is judged on: two configured providers, one
 * unconfigured, one configured provider whose allowance is unmeasured, a
 * blocked service, a low quota and a healthy proxy.
 */
export function mixed(): OverviewFixture {
  return {
    providers: [
      { name: 'cloudflare', capabilities: ['notifications', 'database'], configured: true },
      { name: 'resend', capabilities: ['notifications'], configured: true },
      { name: 'context7', capabilities: ['ai'], configured: true },
      { name: 'vercel', capabilities: ['compute'], configured: false },
    ],
    quotas: [
      quota('cloudflare', 'notifications', 12, { limit: 100, used: 88, remaining: 12 }),
      quota('cloudflare', 'database', 0, { limit: 100, used: 100, remaining: 0 }),
      quota('resend', 'notifications', null, null),
      quota('context7', 'ai', null, null),
      quota('vercel', 'compute', 64, { limit: 200, used: 72, remaining: 128 }),
    ],
    decisions: [
      decision(4, 'cloudflare', 'notifications', 'highest-headroom', 'sent', 2),
      decision(3, 'resend', 'notifications', 'fallback', 'failed', 3, 'Provider quota rejected'),
      decision(2, 'cloudflare', 'database', 'highest-headroom', 'sent', 18),
      decision(1, null, 'ai', 'highest-headroom', 'failed', 25, 'No verified quota headroom'),
    ],
    pin: { provider: null },
    readiness: [
      {
        capability: 'notifications',
        operation: 'notify',
        ready: true,
        blockedByAllowance: false,
        pin: null,
        candidate: { provider: 'cloudflare', account: 'default', headroomPercent: 12 },
        alternative: null,
        candidates: [
          { provider: 'cloudflare', account: 'default', headroomPercent: 12, reason: 'ready' },
          {
            provider: 'resend',
            account: 'default',
            headroomPercent: null,
            reason: 'no-verified-allowance',
          },
        ],
      },
      {
        capability: 'database',
        operation: 'act',
        ready: false,
        blockedByAllowance: false,
        pin: null,
        candidate: null,
        alternative: null,
        candidates: [
          {
            provider: 'cloudflare',
            account: 'default',
            headroomPercent: 0,
            reason: 'allowance-exhausted',
          },
        ],
      },
      {
        capability: 'database',
        operation: 'create',
        ready: false,
        blockedByAllowance: true,
        pin: null,
        candidate: null,
        alternative: null,
        candidates: [
          {
            provider: 'cloudflare',
            account: 'default',
            headroomPercent: 0,
            reason: 'free-allowance-guard',
          },
        ],
      },
      {
        capability: 'ai',
        operation: 'act',
        ready: false,
        blockedByAllowance: false,
        pin: null,
        candidate: null,
        alternative: null,
        candidates: [
          {
            provider: 'context7',
            account: 'default',
            headroomPercent: null,
            reason: 'no-verified-allowance',
          },
        ],
      },
      {
        capability: 'compute',
        operation: 'act',
        ready: false,
        blockedByAllowance: false,
        pin: null,
        candidate: null,
        alternative: null,
        candidates: [
          { provider: 'vercel', account: 'default', headroomPercent: 64, reason: 'no-credentials' },
        ],
      },
    ],
    proxy: {
      activeConnections: 3,
      totalConnections: 128,
      bytesFromClient: 1_048_576,
      bytesToClient: 2_097_152,
      lastError: null,
      target: 'mysql.internal:3306',
      uptimeSeconds: 86_400,
    },
  };
}

/** Nothing connected yet: the setup state. */
export function empty(): OverviewFixture {
  return {
    providers: [
      { name: 'cloudflare', capabilities: ['notifications', 'database'], configured: false },
      { name: 'resend', capabilities: ['notifications'], configured: false },
    ],
    quotas: [],
    decisions: [],
    pin: { provider: null },
    readiness: [],
    proxy: null,
  };
}

/** Exactly one configured provider: every route depends on it. */
export function single(): OverviewFixture {
  const base = mixed();
  return {
    ...base,
    providers: base.providers.map((provider) => ({
      ...provider,
      configured: provider.name === 'cloudflare',
    })),
    quotas: base.quotas.filter((row) => row.provider === 'cloudflare'),
  };
}

/** Many providers: the provider cell must cap icons at three plus a count. */
export function many(): OverviewFixture {
  const base = mixed();
  return {
    ...base,
    providers: [
      ...base.providers,
      { name: 'oracle-cloud', capabilities: ['compute', 'database'], configured: true },
      { name: 'firecrawl', capabilities: ['search', 'database'], configured: true },
      { name: 'neon', capabilities: ['database'], configured: true },
      { name: 'supabase', capabilities: ['database', 'storage'], configured: false },
      { name: 'turso', capabilities: ['database', 'storage'], configured: true },
    ],
  };
}
