'use client';

import { TriangleAlert } from 'lucide-react';
import { ApiErrorState } from '@/components/api-state';
import { Button } from '@/components/ui/button';
import type { ApiResource } from '@/hooks/use-api-resource';

function updatedLabel(timestamp?: number) {
  return timestamp
    ? new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : 'an earlier load';
}

/** A failed refresh over data we already had keeps the data and says it is old. */
export function StaleNote({
  resource,
  onRetry,
}: {
  resource: ApiResource<unknown>;
  onRetry: () => void;
}) {
  if (resource.status !== 'error' || resource.previous === undefined) return null;
  return (
    <div
      role="status"
      className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-status-warning/30 bg-status-warning/10 px-3 py-2 text-xs"
    >
      <TriangleAlert className="text-status-warning size-3.5 shrink-0" aria-hidden />
      <span>
        Showing data from {updatedLabel(resource.updatedAt)}; the refresh failed: {resource.message}
      </span>
      <Button variant="link" size="sm" className="h-auto px-0 text-xs" onClick={onRetry}>
        Retry
      </Button>
    </div>
  );
}

/** A source that never loaded: one honest error with a retry. */
export function LoadError({
  resource,
  onRetry,
  title,
}: {
  resource: ApiResource<unknown>;
  onRetry: () => void;
  title?: string;
}) {
  if (resource.status !== 'error' || resource.previous !== undefined) return null;
  return <ApiErrorState title={title} message={resource.message} onRetry={onRetry} />;
}
