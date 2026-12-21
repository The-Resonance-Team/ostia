'use client';

import { AlertCircle, Inbox, RotateCw } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';

/** The shared failure state with the API error and a retry. */
export function ApiErrorState({
  title = 'Could not load control data',
  message,
  onRetry,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
}) {
  return (
    <Alert variant="destructive">
      <AlertCircle />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>
        <p>{message}</p>
        {onRetry && (
          <Button variant="outline" size="sm" className="mt-3" onClick={onRetry}>
            <RotateCw /> Retry
          </Button>
        )}
      </AlertDescription>
    </Alert>
  );
}

/** The shared loading state: a few skeleton rows where content will appear. */
export function ApiLoadingState({ rows = 3, label }: { rows?: number; label?: string }) {
  return (
    <div role="status" className="space-y-3" aria-busy="true" aria-label={label ?? 'Loading'}>
      {Array.from({ length: rows }, (_, index) => (
        <Skeleton key={index} className="h-10 w-full" />
      ))}
    </div>
  );
}

/**
 * The honest empty state: no rows is a fact, not a reason to invent some.
 * `comingWith` names the capability that will bring the data later.
 */
export function EmptyState({
  title = 'No data yet',
  description,
  comingWith,
  action,
}: {
  title?: string;
  description?: string;
  comingWith?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed px-6 py-12 text-center">
      <Inbox className="text-muted-foreground size-8" />
      <p className="font-medium">{title}</p>
      {description && <p className="text-muted-foreground max-w-md text-sm">{description}</p>}
      {comingWith && <p className="text-muted-foreground text-xs">Coming with {comingWith}.</p>}
      {action}
    </div>
  );
}
