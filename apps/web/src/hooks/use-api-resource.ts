'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ControlApiError } from '@/lib/control-api';

/**
 * Loading, error or the loaded value - the one shape every API page renders.
 * An error keeps the last good value in `previous` so a failed refresh can
 * show stale data instead of blanking the page.
 */
export type ApiResource<T> =
  | { status: 'loading' }
  | {
      status: 'error';
      message: string;
      errorStatus?: number;
      previous?: T;
      updatedAt?: number;
    }
  | { status: 'ready'; data: T; updatedAt: number };

/**
 * Loads one API resource and reloads it on demand.
 *
 * `load` must be stable (wrap it in `useCallback`): it is the effect's only
 * input besides the reload counter. An aborted load - the component unmounted
 * or a reload started - never writes state.
 */
export function useApiResource<T>(load: (signal: AbortSignal) => Promise<T>): {
  resource: ApiResource<T>;
  reload: () => void;
  /** True while a load is in flight, including a refresh over stale data. */
  pending: boolean;
} {
  const [resolved, setResolved] = useState<{ load: typeof load; resource: ApiResource<T> }>();
  const [version, setVersion] = useState(0);
  const [pending, setPending] = useState(true);
  const lastGood = useRef<{ load: typeof load; data: T; updatedAt: number }>(undefined);

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal).then(
      (data) => {
        if (controller.signal.aborted) return;
        const updatedAt = Date.now();
        lastGood.current = { load, data, updatedAt };
        setResolved({ load, resource: { status: 'ready', data, updatedAt } });
        setPending(false);
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof Error && error.name === 'AbortError') return;
        const previous = lastGood.current?.load === load ? lastGood.current : undefined;
        setResolved({
          load,
          resource: {
            status: 'error',
            errorStatus: error instanceof ControlApiError ? error.status : undefined,
            message: error instanceof Error ? error.message : 'Unknown error',
            previous: previous?.data,
            updatedAt: previous?.updatedAt,
          },
        });
        setPending(false);
      },
    );
    return () => controller.abort();
    // `version` is not read inside: it is the reload trigger.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [load, version]);

  const reload = useCallback(() => {
    setPending(true);
    setVersion((current) => current + 1);
  }, []);
  return {
    resource: resolved?.load === load ? resolved.resource : { status: 'loading' },
    reload,
    pending,
  };
}
