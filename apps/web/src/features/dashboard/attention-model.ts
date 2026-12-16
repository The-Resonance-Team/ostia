import type { ProviderName, RoutingReadiness, ScopeReason } from '@ostia/contracts';
import type { StatusTone } from '@/components/status-pill';
import type { ProxyStatus } from '@/features/proxy/proxy-status';
import type { Capability, Provider, QuotaReport } from '@/lib/control-api';
import { connectProviderHref, scopedHref } from '@/lib/control-links';
import {
  capabilityLabel,
  LOW_HEADROOM_THRESHOLD,
  percentLabel,
  providerLabel,
  scopeReasonInfo,
} from '@/lib/operations-display';
import { operationReason } from './model';

export type AttentionReason = ScopeReason | 'proxy-unreachable' | 'proxy-error';

export type AttentionItem = {
  key: string;
  label: string;
  detail: string;
  href: string;
  tone: StatusTone;
};

export type AttentionGroup = {
  key: string;
  reason: AttentionReason;
  provider: ProviderName | null;
  title: string;
  summary: string;
  href: string;
  tone: StatusTone;
  items: AttentionItem[];
};

const REASON_ORDER: AttentionReason[] = [
  'proxy-unreachable',
  'free-allowance-guard',
  'allowance-exhausted',
  'no-credentials',
  'no-verified-allowance',
  'outside-pin',
  'low-allowance',
  'proxy-error',
];

function reasonLabel(reason: AttentionReason): string {
  if (reason === 'proxy-unreachable') return 'MySQL proxy unreachable';
  if (reason === 'proxy-error') return 'MySQL proxy relay error';
  return scopeReasonInfo[reason].label;
}

function reasonTone(reason: AttentionReason): StatusTone {
  if (reason === 'proxy-unreachable') return 'danger';
  if (reason === 'proxy-error') return 'warning';
  return scopeReasonInfo[reason].tone;
}

/** Where the operator fixes one grouped cause. */
export function fixHref(
  reason: AttentionReason,
  provider: ProviderName | null,
  capability: Capability,
): string {
  switch (reason) {
    case 'no-credentials':
      return connectProviderHref(provider, capability);
    case 'no-verified-allowance':
      return scopedHref('/providers', { provider, quotaCapability: capability });
    case 'allowance-exhausted':
    case 'low-allowance':
      return scopedHref('/analytics/quotas', { provider, capability });
    case 'free-allowance-guard':
    case 'outside-pin':
      return scopedHref('/analytics/quotas', { provider, capability });
    default:
      return '/system#proxy';
  }
}

function operationDetail(reason: ScopeReason, row: RoutingReadiness): string {
  if (reason === 'no-credentials') return 'Credentials are incomplete.';
  if (reason === 'no-verified-allowance') return 'No verified provider measurement.';
  if (reason === 'allowance-exhausted') return 'Allowance is used up.';
  if (reason === 'free-allowance-guard') return 'Every account for this service is exhausted.';
  if (reason === 'outside-pin')
    return `Excluded by the ${row.pin ? providerLabel(row.pin) : 'routing'} pin.`;
  return 'No eligible route.';
}

/**
 * Needs attention groups by root cause: one group per reason code and
 * Provider, with every affected operation inside. Quota alerts merge into the
 * routing group when they share a cause, so one cause appears once.
 */
export function attentionGroups(input: {
  readiness: RoutingReadiness[];
  providers: Provider[];
  quotas: QuotaReport[];
  proxy: ProxyStatus | null;
  proxyPending: boolean;
}): AttentionGroup[] {
  const configured = new Set(
    input.providers.filter((provider) => provider.configured).map((provider) => provider.name),
  );
  const groups = new Map<string, AttentionGroup>();
  const add = (reason: AttentionReason, provider: ProviderName | null, item: AttentionItem) => {
    const key = `${reason}:${provider ?? 'all'}`;
    const existing = groups.get(key);
    if (existing) {
      if (!existing.items.some((entry) => entry.key === item.key)) existing.items.push(item);
      return;
    }
    groups.set(key, {
      key,
      reason,
      provider,
      title: provider ? `${providerLabel(provider)} · ${reasonLabel(reason)}` : reasonLabel(reason),
      summary: '',
      href: item.href,
      tone: reasonTone(reason),
      items: [item],
    });
  };

  if (!input.proxyPending) {
    if (!input.proxy) {
      add('proxy-unreachable', null, {
        key: 'proxy',
        label: 'MySQL proxy',
        detail: 'The API could not retrieve proxy metrics.',
        href: '/system#proxy',
        tone: 'danger',
      });
    } else if (input.proxy.lastError) {
      add('proxy-error', null, {
        key: 'proxy',
        label: 'MySQL proxy',
        detail: input.proxy.lastError,
        href: '/system#proxy',
        tone: 'warning',
      });
    }
  }

  for (const row of input.readiness) {
    if (row.ready) continue;
    const reason = operationReason(row, configured);
    const candidate = (row.candidates ?? []).find(
      (item) => item.reason === reason && configured.has(item.provider),
    );
    // A Provider that is entirely off is Disabled, not an error to review.
    if (
      !candidate &&
      (reason === 'no-credentials' ||
        reason === 'no-verified-allowance' ||
        reason === 'allowance-exhausted')
    )
      continue;
    const provider =
      reason === 'free-allowance-guard'
        ? null
        : reason === 'outside-pin'
          ? row.pin
          : (candidate?.provider ?? null);
    add(reason, provider, {
      key: `${row.capability}:${row.operation}`,
      label: `${capabilityLabel(row.capability)} · ${row.operation}`,
      detail: operationDetail(reason, row),
      href: fixHref(reason, provider, row.capability),
      tone: reasonTone(reason),
    });
  }

  for (const report of input.quotas) {
    const provider = input.providers.find((entry) => entry.name === report.provider);
    if (!provider?.configured || !provider.capabilities.includes(report.capability)) continue;
    if (
      report.unknown ||
      report.headroomPercent === null ||
      report.headroomPercent >= LOW_HEADROOM_THRESHOLD
    )
      continue;
    const reason: ScopeReason =
      report.headroomPercent <= 0 ? 'allowance-exhausted' : 'low-allowance';
    add(reason, report.provider, {
      key: `${report.capability}:${report.account}`,
      label: `${capabilityLabel(report.capability)} · ${report.account}`,
      detail: `${percentLabel(report.headroomPercent)} headroom.`,
      href: scopedHref('/analytics/quotas', {
        provider: report.provider,
        account: report.account,
        capability: report.capability,
      }),
      tone: reasonTone(reason),
    });
  }

  const list = [...groups.values()];
  for (const group of list) {
    const noun =
      group.reason === 'proxy-unreachable' || group.reason === 'proxy-error'
        ? 'signal'
        : group.reason === 'low-allowance' || group.reason === 'allowance-exhausted'
          ? 'account quota'
          : 'operation';
    group.summary = `${group.items.length} ${noun}${group.items.length === 1 ? '' : 's'}`;
  }
  return list.toSorted(
    (a, b) =>
      REASON_ORDER.indexOf(a.reason) - REASON_ORDER.indexOf(b.reason) ||
      (a.provider ?? '').localeCompare(b.provider ?? ''),
  );
}
