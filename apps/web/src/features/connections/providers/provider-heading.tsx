import Link from 'next/link';
import { Activity, ArrowUpRight } from 'lucide-react';
import { PageHeading } from '@/components/control-page';
import { QuotaBadge } from '@/components/quota-bar';
import { StatusPill } from '@/components/status-pill';
import { Button } from '@/components/ui/button';
import type { Provider, QuotaReport } from '@/lib/control-api';
import { providerDetailHref } from '@/lib/control-links';
import { providerLabel } from '@/lib/operations-display';
import { summarizeQuotas } from '@/lib/provider-quotas';
import { providerConsoles } from '@/lib/service-catalog';
import type { ConnectionDirectory } from '../model';
import { cloudflarePrimaryCoverage } from './cloudflare-coverage';
import { accountNames, providerConnections, serviceCoverage } from './data';
import { VerifyProviderAccess } from './verify-access';

export function ProviderHeading({
  provider,
  directory,
  providerQuotas,
  showVerify,
  activity = false,
  reload,
}: {
  provider: Provider;
  directory: ConnectionDirectory;
  providerQuotas: QuotaReport[];
  showVerify: boolean;
  /** The activity view is already open, so its button would link to itself. */
  activity?: boolean;
  reload: () => void;
}) {
  const summary = summarizeQuotas(providerQuotas);
  const accounts = accountNames(directory, provider.name);
  const { ready, total } = serviceCoverage(provider, directory);
  const connections = providerConnections(directory, provider.name);
  const coverage =
    provider.name === 'cloudflare'
      ? cloudflarePrimaryCoverage(directory.cloudflare, connections)
      : undefined;
  const canVerify = connections.some(
    ({ configured, checkSupported }) => configured && checkSupported,
  );
  return (
    <PageHeading
      title={providerLabel(provider.name)}
      description={`${accounts.length} ${accounts.length === 1 ? 'account' : 'accounts'} · ${coverage?.primaryCount ? coverage.summary : `${ready}/${total} services configured`}`}
      actions={
        <>
          {coverage && <StatusPill tone={coverage.badge.tone}>{coverage.badge.label}</StatusPill>}
          {summary.measured > 0 && <QuotaBadge report={summary.lowest} labelState />}
          {canVerify && showVerify && (
            <VerifyProviderAccess provider={provider.name} onChecked={reload} />
          )}
          {!activity && (
            <Button asChild variant="outline" size="sm">
              <Link href={providerDetailHref(provider.name, { tab: 'accounts', activity: '1' })}>
                <Activity aria-hidden /> Activity
              </Link>
            </Button>
          )}
          <Button asChild variant="outline" size="sm">
            <a href={providerConsoles[provider.name]} target="_blank" rel="noreferrer">
              Provider console <ArrowUpRight />
            </a>
          </Button>
        </>
      }
    />
  );
}
