import { cn } from '@/lib/utils';

export type StatusTone = 'good' | 'warning' | 'danger' | 'neutral' | 'primary';

export const statusText: Record<StatusTone, string> = {
  good: 'text-status-good',
  warning: 'text-status-warning',
  danger: 'text-status-danger',
  neutral: 'text-status-neutral',
  primary: 'text-primary',
};

const statusSurface: Record<StatusTone, string> = {
  good: 'border-status-good/20 bg-status-good/10',
  warning: 'border-status-warning/20 bg-status-warning/10',
  danger: 'border-status-danger/20 bg-status-danger/10',
  neutral: 'border-status-neutral/20 bg-status-neutral/10',
  primary: 'border-primary/20 bg-primary/10',
};

export function StatusPill({
  children,
  tone = 'neutral',
  className,
}: {
  children: React.ReactNode;
  tone?: StatusTone;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex w-fit shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs leading-4 font-medium whitespace-nowrap',
        statusText[tone],
        statusSurface[tone],
        className,
      )}
    >
      <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-current" />
      {children}
    </span>
  );
}
