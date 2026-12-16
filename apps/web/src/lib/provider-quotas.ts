import type { Capability, Provider, QuotaReport } from '@/lib/control-api';
import { providerDetailHref } from '@/lib/control-links';
import { quotaState, type QuotaState } from '@/lib/operations-display';

export type CapabilityQuota = { capability: Capability; report?: QuotaReport };

export type ProviderQuotaAccount = {
  name: string;
  quotas: CapabilityQuota[];
};

export type ProviderQuotaInventory = {
  provider: Provider;
  accounts: ProviderQuotaAccount[];
};

export function providerQuotaInventory(
  providers: Provider[],
  reports: QuotaReport[],
): ProviderQuotaInventory[] {
  return providers.map((provider) => {
    const byAccount = new Map<string, Map<Capability, QuotaReport>>();
    for (const report of reports) {
      if (report.provider !== provider.name) continue;
      const name = report.account ?? 'default';
      const quotas = byAccount.get(name) ?? new Map<Capability, QuotaReport>();
      quotas.set(report.capability, report);
      byAccount.set(name, quotas);
    }
    const names = byAccount.size ? [...byAccount.keys()].toSorted() : ['default'];

    return {
      provider,
      accounts: names.map((name) => ({
        name,
        quotas: provider.capabilities.map((capability) => ({
          capability,
          report: byAccount.get(name)?.get(capability),
        })),
      })),
    };
  });
}

export function summarizeQuotas(reports: (QuotaReport | undefined)[]) {
  const counts: Record<QuotaState, number> = {
    available: 0,
    low: 0,
    exhausted: 0,
    unknown: 0,
    missing: 0,
  };
  let lowest: QuotaReport | undefined;

  for (const report of reports) {
    const state = quotaState(report);
    counts[state]++;
    if (report && report.headroomPercent !== null && state !== 'unknown') {
      if (lowest?.headroomPercent == null || report.headroomPercent < lowest.headroomPercent) {
        lowest = report;
      }
    }
  }

  return {
    counts,
    lowest,
    total: reports.length,
    measured: counts.available + counts.low + counts.exhausted,
  };
}

export function providerQuotaHref(
  provider: Provider['name'],
  account?: string | null,
  capability?: Capability | null,
) {
  return providerDetailHref(provider, {
    tab: 'accounts',
    account,
    capability,
  });
}
