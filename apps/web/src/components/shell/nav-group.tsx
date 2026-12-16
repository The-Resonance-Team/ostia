'use client';

import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  useSidebar,
} from '@/components/ui/sidebar';
import { Badge } from '@/components/ui/badge';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { NavCollapsible, NavGroup as NavGroupProps, NavItem, NavLink } from './types';

type Location = { pathname: string };

/** One navigation group: links, and collapsibles that expand to their links. */
export function NavGroup({ title, items, pathname }: NavGroupProps & Location) {
  const { state, isMobile } = useSidebar();
  const location = { pathname };
  return (
    <SidebarGroup>
      <SidebarGroupLabel>{title}</SidebarGroupLabel>
      <SidebarMenu>
        {items.map((item) => {
          const key = `${item.title}-${'url' in item ? item.url : ''}`;
          if (!isCollapsible(item)) return <MenuLink key={key} item={item} location={location} />;
          if (state === 'collapsed' && !isMobile)
            return <CollapsedDropdown key={key} item={item} location={location} />;
          return <MenuCollapsible key={key} item={item} location={location} />;
        })}
      </SidebarMenu>
    </SidebarGroup>
  );
}

function NavBadge({ children }: { children: ReactNode }) {
  return <Badge className="rounded-full px-1 py-0 text-xs">{children}</Badge>;
}

function MenuLink({ item, location }: { item: NavLink; location: Location }) {
  const { setOpenMobile } = useSidebar();
  const { current } = linkDestination(item, location);
  return (
    <SidebarMenuItem>
      <SidebarMenuButton asChild isActive={Boolean(current)} tooltip={item.title}>
        <Link href={item.url} aria-current={current} onClick={() => setOpenMobile(false)}>
          {item.icon && <item.icon />}
          <span>{item.title}</span>
          {item.badge && <NavBadge>{item.badge}</NavBadge>}
        </Link>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

function MenuCollapsible({ item, location }: { item: NavCollapsible; location: Location }) {
  const { setOpenMobile } = useSidebar();
  const links = item.items.map((sub) => ({ ...sub, ...linkDestination(sub, location) }));
  const active = links.some(({ current }) => current);
  const [expanded, setExpanded] = useState({ active, open: active });
  if (active !== expanded.active) setExpanded({ active, open: active || expanded.open });
  return (
    <Collapsible
      asChild
      open={expanded.open}
      onOpenChange={(open) => setExpanded({ active, open })}
      className="group/collapsible"
    >
      <SidebarMenuItem>
        <CollapsibleTrigger asChild>
          <SidebarMenuButton tooltip={item.title} isActive={active && !expanded.open}>
            {item.icon && <item.icon />}
            <span>{item.title}</span>
            {item.badge && <NavBadge>{item.badge}</NavBadge>}
            <ChevronRight className="ms-auto transition-transform duration-200 group-data-[state=open]/collapsible:rotate-90 rtl:rotate-180" />
          </SidebarMenuButton>
        </CollapsibleTrigger>
        <CollapsibleContent className="CollapsibleContent">
          <SidebarMenuSub>
            {links.map(({ title, icon: Icon, badge, url, current }) => (
              <SidebarMenuSubItem key={title}>
                <SidebarMenuSubButton asChild isActive={Boolean(current)}>
                  <Link href={url} aria-current={current} onClick={() => setOpenMobile(false)}>
                    {Icon && <Icon />}
                    <span>{title}</span>
                    {badge && <NavBadge>{badge}</NavBadge>}
                  </Link>
                </SidebarMenuSubButton>
              </SidebarMenuSubItem>
            ))}
          </SidebarMenuSub>
        </CollapsibleContent>
      </SidebarMenuItem>
    </Collapsible>
  );
}

function CollapsedDropdown({ item, location }: { item: NavCollapsible; location: Location }) {
  const links = item.items.map((sub) => ({ ...sub, ...linkDestination(sub, location) }));
  return (
    <SidebarMenuItem>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <SidebarMenuButton tooltip={item.title} isActive={links.some(({ current }) => current)}>
            {item.icon && <item.icon />}
            <span>{item.title}</span>
            {item.badge && <NavBadge>{item.badge}</NavBadge>}
            <ChevronRight className="ms-auto transition-transform duration-200 group-data-[state=open]/collapsible:rotate-90" />
          </SidebarMenuButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="right" align="start" sideOffset={4}>
          <DropdownMenuLabel>
            {item.title} {item.badge ? `(${item.badge})` : ''}
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          {links.map(({ title, icon: Icon, badge, url, current }) => (
            <DropdownMenuItem key={title} asChild>
              <Link href={url} aria-current={current} className={current ? 'bg-secondary' : ''}>
                {Icon && <Icon />}
                <span className="max-w-52 text-wrap">{title}</span>
                {badge && <span className="ms-auto text-xs">{badge}</span>}
              </Link>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </SidebarMenuItem>
  );
}

function isCollapsible(item: NavItem): item is NavCollapsible {
  return Array.isArray((item as NavCollapsible).items);
}

/** Whether a link is the current page or a parent of it. */
function linkDestination(item: NavLink, { pathname }: Location) {
  const [path] = item.url.split('?');
  const current =
    pathname === path
      ? ('page' as const)
      : item.matchNested && pathname.startsWith(`${path}/`)
        ? ('location' as const)
        : undefined;
  return { current };
}
