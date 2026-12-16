import {
  Activity,
  Boxes,
  ChartNoAxesCombined,
  KeyRound,
  LayoutDashboard,
  LockKeyhole,
  Palette,
  Settings,
  Wrench,
} from 'lucide-react';
import { Logo } from '@/assets/logo';
import { manageKeysHref, newKeyHref } from '@/lib/access-key-links';
import { routes } from '@/lib/routes';
import type { ShellNavigation } from '@/components/shell/types';

/**
 * The dashboard navigation.
 *
 * Destinations come from the URL contract (`@/lib/routes`); the grouped
 * structure is the Hub console's, unchanged.
 */
export const navigation: ShellNavigation = {
  user: {
    name: 'Operator',
    email: 'operator@workspace.local',
    avatar: '/avatars/operator.svg',
  },
  identity: {
    name: 'Ostia',
    logo: Logo,
    tagline: 'Providers & operations',
  },
  navGroups: [
    {
      title: 'Operations',
      items: [
        { title: 'Overview', url: routes.overview, icon: LayoutDashboard },
        {
          title: 'Analytics',
          icon: ChartNoAxesCombined,
          items: [
            { title: 'Quotas', url: routes.quotas, matchNested: true },
            { title: 'History', url: routes.history },
          ],
        },
        { title: 'Inventory', url: routes.inventory, icon: Boxes },
      ],
    },
    {
      title: 'Workspace',
      items: [
        {
          title: 'Connections',
          icon: LockKeyhole,
          items: [
            { title: 'Overview', url: routes.connections },
            { title: 'Providers', url: routes.providers, matchNested: true },
          ],
        },
        {
          title: 'API Keys',
          icon: KeyRound,
          items: [
            { title: 'Manage keys', url: manageKeysHref },
            { title: 'Create key', url: newKeyHref },
          ],
        },
        { title: 'MCP Access', url: routes.mcpAccess, icon: LockKeyhole },
        { title: 'System health', url: routes.system, icon: Activity },
        {
          title: 'Settings',
          icon: Settings,
          items: [
            { title: 'Control', url: routes.settings, icon: Wrench },
            { title: 'Appearance', url: routes.appearance, icon: Palette },
          ],
        },
      ],
    },
  ],
};
