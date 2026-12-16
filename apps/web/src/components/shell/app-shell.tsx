'use client';

import { useState } from 'react';
import { useHydrated } from '@/hooks/use-hydrated';
import { getCookie } from '@/lib/cookies';
import { cn } from '@/lib/utils';
import { LayoutProvider } from '@/context/layout-provider';
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar';
import { SkipToMain } from '@/components/skip-to-main';
import { useWorkspace } from '@/context/workspace-provider';
import { AppSidebar } from './app-sidebar';

/**
 * The authenticated dashboard shell: sidebar plus the content inset.
 *
 * The sidebar starts open on the server and follows the saved cookie once the
 * page hydrates, so the first paint and the client agree.
 */
export function AppShell({ children }: { children: React.ReactNode }) {
  const { scope } = useWorkspace();
  const hydrated = useHydrated();
  const [sidebarOpen, setSidebarOpen] = useState<boolean>();
  const open = sidebarOpen ?? (!hydrated || getCookie('sidebar_state') !== 'false');
  return (
    <LayoutProvider>
      <SidebarProvider open={open} onOpenChange={setSidebarOpen}>
        <SkipToMain />
        <AppSidebar />
        <SidebarInset
          data-workspace={scope}
          className={cn(
            '@container/content',
            'has-data-[layout=fixed]:h-svh',
            'peer-data-[variant=inset]:has-data-[layout=fixed]:h-[calc(100svh-(var(--spacing)*4))]',
          )}
        >
          {children}
        </SidebarInset>
      </SidebarProvider>
    </LayoutProvider>
  );
}
