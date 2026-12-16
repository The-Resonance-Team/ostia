'use client';

import type { ShellIdentity } from './types';

/** The product mark and name at the top of the sidebar. */
export function AppIdentity({ identity }: { identity: ShellIdentity }) {
  const Logo = identity.logo;
  return (
    <div className="flex min-h-12 items-center gap-2.5 px-2 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0">
      <Logo className="size-8 shrink-0" />
      <div className="grid min-w-0 text-start leading-tight group-data-[collapsible=icon]:sr-only">
        <span className="text-foreground truncate text-sm font-semibold">{identity.name}</span>
        <span className="text-muted-foreground truncate text-[11px]">{identity.tagline}</span>
      </div>
    </div>
  );
}
