'use client';

import { ControlHeader, PageHeading } from '@/components/control-page';
import { Main } from '@/components/layout/main';

export function Settings({ children }: { children: React.ReactNode }) {
  return (
    <>
      <ControlHeader section="Settings" />
      <Main className="space-y-6">
        <PageHeading
          title="Settings"
          description="Inspect runtime configuration and manage display preferences."
        />
        {children}
      </Main>
    </>
  );
}
