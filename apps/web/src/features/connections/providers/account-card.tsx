import Link from 'next/link';
import type { Provider, QuotaReport } from '@/lib/control-api';
import { ProviderLogo } from '@/components/provider-logo';
import { QuotaBadge } from '@/components/quota-bar';
import { QuotaDistribution } from '@/components/quota-distribution';
import { StatusPill } from '@/components/status-pill';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { connectionGroupStatus, statusSummary } from '@/lib/connection-status';
import { providerDetailHref, scopedHref } from '@/lib/control-links';
import { summarizeQuotas } from '@/lib/provider-quotas';
import { accountHref, type ConnectionDirectory } from '../model';
import { UnavailableServices } from '../unavailable-services';
import { cloudflareReadCoverage, type CloudflareAccountDetails } from './cloudflare-coverage';
import { providerConnections } from './data';
import { QuotaSection } from './quota-section';

export function AccountCard({
  provider,
  account,
  cloudflareAccount,
  directory,
  quotas,
  highlight = false,
  highlightCapability,
}: {
  provider: Provider;
  account: string;
  cloudflareAccount?: CloudflareAccountDetails;
  directory: ConnectionDirectory;
  quotas: QuotaReport[];
  highlight?: boolean;
  highlightCapability?: string;
}) {
  const meta = directory.accounts.find(
    (entry) => entry.provider === provider.name && entry.account === account,
  );
  const connections = providerConnections(directory, provider.name).filter(
    (entry) => entry.account === account,
  );
  const coverage = provider.name === 'cloudflare' ? cloudflareReadCoverage(connections) : undefined;
  const info = coverage?.badge ?? connectionGroupStatus(connections);
  const summary = summarizeQuotas(
    provider.capabilities.map((capability) =>
      quotas.find((report) => report.capability === capability),
    ),
  );
  const configured = connections.filter((entry) => entry.configured).length;
  const address = { provider: provider.name, account };
  return (
    <Card
      id={`provider-account-${account}`}
      className={highlight ? 'gap-3 py-4 ring-primary/40 ring-2' : 'gap-3 py-4'}
    >
      <CardHeader className="gap-2 px-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex min-w-0 items-center gap-2 text-base">
            <ProviderLogo provider={provider.name} compact />
            <Link href={accountHref(address)} className="min-w-0 break-words hover:underline">
              {cloudflareAccount?.name ?? account}
            </Link>
            {meta?.email && (
              <span className="text-muted-foreground truncate text-xs font-normal">
                {meta.email}
              </span>
            )}
          </CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill tone={info?.tone ?? 'neutral'}>{info?.label ?? 'No services'}</StatusPill>
            <Button asChild size="sm" variant="ghost">
              <Link
                href={providerDetailHref(provider.name, {
                  tab: 'accounts',
                  account,
                  activity: '1',
                })}
              >
                Activity
              </Link>
            </Button>
          </div>
        </div>
        {meta?.note && <p className="text-muted-foreground text-xs">{meta.note}</p>}
        {cloudflareAccount && (
          <p className="text-muted-foreground break-all text-xs">
            {cloudflareAccount.id} · {cloudflareAccount.tokenCount}{' '}
            {cloudflareAccount.tokenCount === 1 ? 'token' : 'tokens'}
          </p>
        )}
        <p className="text-muted-foreground text-xs">
          {coverage
            ? `${coverage.verified}/${coverage.total} service checks verified`
            : `${configured}/${connections.length} service connections configured`}{' '}
          · {statusSummary(connections)}
        </p>
      </CardHeader>
      <CardContent className="space-y-3 px-4">
        <UnavailableServices connections={connections} />
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs">
          {summary.measured > 0 && (
            <>
              <QuotaBadge report={summary.lowest} labelState />
              <span className="text-muted-foreground tabular-nums">
                {summary.measured}/{summary.total} measured
              </span>
            </>
          )}
          <Link className="underline" href={scopedHref('/analytics/quotas', address)}>
            Quota history
          </Link>
          <Link className="underline" href={scopedHref('/inventory', address)}>
            Inventory
          </Link>
        </div>
        {summary.measured > 0 && <QuotaDistribution counts={summary.counts} compact />}
        {(summary.measured > 0 || highlightCapability) && (
          <QuotaSection
            provider={provider}
            account={account}
            quotas={quotas}
            open={Boolean(highlightCapability)}
            highlightCapability={highlightCapability}
          />
        )}
      </CardContent>
    </Card>
  );
}
