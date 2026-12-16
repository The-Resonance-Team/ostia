'use client';

import { usePathname } from 'next/navigation';
import { navigation } from '@/config/navigation';
import { NavGroup } from './nav-group';

/** Every navigation group, with the current route highlighted. */
export function SidebarNavigation() {
  const pathname = usePathname();
  return (
    <nav aria-label="Ostia" className="flex flex-col gap-2">
      {navigation.navGroups.map((group) => (
        <NavGroup key={group.title} {...group} pathname={pathname} />
      ))}
    </nav>
  );
}
