import { Suspense } from 'react';
import { AppShell } from '@/components/shell/app-shell';

/** The dashboard shell wraps every screen; each feature owns its header and data. */
export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense>
      <AppShell>{children}</AppShell>
    </Suspense>
  );
}
