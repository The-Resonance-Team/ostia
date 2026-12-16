import { useId } from 'react';
import { quotaTones } from '@/components/quota-bar';
import { statusText } from '@/components/status-pill';
import { quotaLabels, type QuotaState } from '@/lib/operations-display';
import { cn } from '@/lib/utils';

export function QuotaDistribution({
  counts,
  compact = false,
}: {
  counts: Record<QuotaState, number>;
  compact?: boolean;
}) {
  const id = useId();
  const segments = (Object.entries(counts) as [QuotaState, number][]).map(
    ([state, count], index, entries) => ({
      state,
      count,
      offset: entries.slice(0, index).reduce((total, [, amount]) => total + amount, 0),
    }),
  );
  const total = segments.reduce((sum, { count }) => sum + count, 0);
  if (total === 0) return null;

  return (
    <div className="space-y-2">
      <svg
        aria-hidden
        viewBox="0 0 100 10"
        preserveAspectRatio="none"
        className={cn(
          'bg-muted block w-full overflow-hidden rounded-full',
          compact ? 'h-1.5' : 'h-2.5',
        )}
      >
        <defs>
          <pattern id={`${id}-unknown`} width="2" height="10" patternUnits="userSpaceOnUse">
            <path
              d="M-0.7 10 0.7 0 M1.3 10 2.7 0"
              className="stroke-status-neutral/65"
              strokeWidth=".35"
            />
          </pattern>
          <pattern id={`${id}-missing`} width="1.8" height="10" patternUnits="userSpaceOnUse">
            <path d="M.7 0 V10" className="stroke-status-neutral/35" strokeWidth=".28" />
          </pattern>
        </defs>
        {segments
          .filter(({ count }) => count > 0)
          .map(({ state, count, offset }) => (
            <rect
              key={state}
              x={(offset * 100) / total}
              width={(count * 100) / total}
              height={10}
              fill={
                state === 'unknown' || state === 'missing' ? `url(#${id}-${state})` : 'currentColor'
              }
              className={statusText[quotaTones[state]]}
            />
          ))}
      </svg>
      <dl className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
        {segments
          .filter(({ count }) => count > 0)
          .map(({ state, count }) => (
            <div key={state} className="inline-flex items-center gap-1.5">
              <span
                aria-hidden
                className={cn('size-1.5 rounded-full bg-current', statusText[quotaTones[state]])}
              />
              <dt className="text-muted-foreground">{quotaLabels[state]}</dt>
              <dd className="font-medium tabular-nums">{count}</dd>
            </div>
          ))}
      </dl>
    </div>
  );
}
