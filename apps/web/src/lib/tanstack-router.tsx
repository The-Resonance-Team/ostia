'use client';

/**
 * Next.js shim for the TanStack Router surface the ported dashboard features
 * use. Each export maps one TanStack primitive onto its Next.js equivalent so
 * the feature code keeps its original call sites.
 */
import NextLink from 'next/link';
import { useRouter as useNextRouter, useSearchParams } from 'next/navigation';
import { type ComponentProps, type ReactNode } from 'react';

export type To = string | { to: string };

export function toHref(to: To): string {
  return typeof to === 'string' ? to : to.to;
}

export type NavigateOpts = {
  to?: To;
  search?:
    | true
    | Record<string, unknown>
    | ((prev: Record<string, unknown>) => Record<string, unknown>);
  replace?: boolean;
};

export type LinkProps = Omit<ComponentProps<typeof NextLink>, 'href' | 'disabled'> & {
  to: To;
  disabled?: boolean;
  children?: ReactNode;
};

export function Link({ to, disabled, ...props }: LinkProps) {
  if (disabled) {
    return (
      <span aria-disabled="true" className="pointer-events-none opacity-50">
        {props.children}
      </span>
    );
  }
  return <NextLink href={toHref(to)} {...props} />;
}

function currentSearch(): Record<string, string> {
  const params = new URLSearchParams(window.location.search);
  const search: Record<string, string> = {};
  for (const [key, value] of params.entries()) search[key] = value;
  return search;
}

function toQuery(search: Record<string, unknown>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(search)) {
    if (value === undefined || value === null || value === '') continue;
    if (Array.isArray(value)) {
      for (const item of value) params.append(key, String(item));
    } else {
      params.set(key, String(value));
    }
  }
  const query = params.toString();
  return query ? `?${query}` : '';
}

export function useNavigate() {
  const router = useNextRouter();
  return ({ to, search, replace }: NavigateOpts) => {
    const pathname = to ? toHref(to) : window.location.pathname;
    const next =
      search === undefined
        ? pathname
        : `${pathname}${toQuery(
            typeof search === 'function'
              ? search(currentSearch())
              : search === true
                ? currentSearch()
                : search,
          )}`;
    if (replace) router.replace(next);
    else router.push(next);
  };
}

export function useRouter() {
  return { history: { go: (delta: number) => window.history.go(delta) } };
}

/**
 * TanStack's `useSearch({ from })` returned the parsed search object of one
 * route. A Next page parses its own URL search params instead.
 */
function useParsedSearch<T>(): T {
  const searchParams = useSearchParams();
  const parsed: Record<string, unknown> = {};
  for (const [key, value] of searchParams.entries()) {
    const current = parsed[key];
    parsed[key] = current === undefined ? value : [...(current as string[]), value];
  }
  return parsed as T;
}

export function useSearch<T = Record<string, unknown>>(_opts?: { from?: string }): T {
  return useParsedSearch<T>();
}
