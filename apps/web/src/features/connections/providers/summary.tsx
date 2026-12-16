import { CircleHelp, Gauge, Layers3, TriangleAlert } from 'lucide-react';
import { statusText, type StatusTone } from '@/components/status-pill';
import { summarizeQuotas, type ProviderQuotaInventory } from '@/lib/provider-quotas';
import { cn } from '@/lib/utils';

export function ProviderSummary({
  entries,
  configured,
}: {
  entries: ProviderQuotaInventory[];
  configured: number;
}) {
  const accounts = entries.flatMap((entry) => entry.accounts);
  const quota = summarizeQuotas(
    accounts.flatMap((account) => account.quotas.map(({ report }) => report)),
  );
  const metrics = [
    {
      title: 'Configured providers',
      value: `${configured}/${entries.length}`,
      hint: `${accounts.length} ${accounts.length === 1 ? 'account' : 'accounts'} in inventory`,
      icon: Layers3,
      tone: 'primary',
    },
    {
      title: 'Measured quotas',
      value: `${quota.measured}/${quota.total}`,
      hint: `${quota.counts.available} available`,
      icon: Gauge,
      tone: 'good',
    },
    {
      title: 'Quotas to review',
      value: quota.counts.low + quota.counts.exhausted,
      hint: `${quota.counts.low} low · ${quota.counts.exhausted} exhausted`,
      icon: TriangleAlert,
      tone: quota.counts.exhausted > 0 ? 'danger' : quota.counts.low > 0 ? 'warning' : 'neutral',
    },
    {
      title: 'Without measurements',
      value: quota.counts.unknown + quota.counts.missing,
      hint: `${quota.counts.unknown} unknown · ${quota.counts.missing} missing`,
      icon: CircleHelp,
      tone: 'neutral',
    },
  ] satisfies {
    title: string;
    value: string | number;
    hint: string;
    icon: typeof Gauge;
    tone: StatusTone;
  }[];

  return (
    <dl className="grid grid-cols-2 gap-2.5 xl:grid-cols-4" aria-label="Provider inventory summary">
      {metrics.map(({ title, value, hint, icon: Icon, tone }) => (
        <div key={title} className="min-w-0 rounded-lg border bg-card p-3 sm:p-4">
          <dt className="text-muted-foreground flex items-center gap-1.5 text-xs font-medium">
            <Icon aria-hidden className={cn('size-3.5 shrink-0', statusText[tone])} /> {title}
          </dt>
          <dd className="mt-2 text-xl font-semibold leading-tight tracking-tight tabular-nums sm:text-2xl">
            {value}
          </dd>
          <dd className="text-muted-foreground mt-1 text-xs">{hint}</dd>
        </div>
      ))}
    </dl>
  );
}
