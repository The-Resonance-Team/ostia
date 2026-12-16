'use client';

import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import type { ShellUser } from './types';

/** Who the console is acting as, at the bottom of the sidebar. */
export function NavUser({ user }: { user: ShellUser }) {
  const initials = user.name.slice(0, 2).toUpperCase();
  return (
    <div className="flex min-h-12 items-center gap-2 px-2 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0">
      <Avatar className="size-8 shrink-0 rounded-lg">
        <AvatarImage src={user.avatar} alt="" />
        <AvatarFallback className="rounded-lg">{initials}</AvatarFallback>
      </Avatar>
      <div className="grid min-w-0 text-start text-sm leading-tight group-data-[collapsible=icon]:sr-only">
        <span className="truncate font-semibold">{user.name}</span>
        <span className="text-muted-foreground truncate text-xs">{user.email}</span>
      </div>
    </div>
  );
}
