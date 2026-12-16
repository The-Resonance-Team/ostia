import Link from 'next/link';
import { PlugZap } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { providerDirectoryHref } from '@/lib/control-links';

/** Nothing connected yet: one instruction and one primary action, not a wall of errors. */
export function SetupPanel() {
  return (
    <Card className="border-dashed">
      <CardContent className="flex flex-col items-start gap-4 px-6 py-10 sm:flex-row sm:items-center">
        <div className="bg-primary/10 text-primary flex size-11 shrink-0 items-center justify-center rounded-full">
          <PlugZap className="size-5" aria-hidden />
        </div>
        <div className="min-w-0 grow space-y-1">
          <h2 className="text-lg font-semibold">Connect your first provider</h2>
          <p className="text-muted-foreground max-w-xl text-sm">
            No provider account is configured yet. Add an account and its credentials, and Overview
            will start showing routing readiness, allowance and proxy health.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button asChild>
            <Link href={providerDirectoryHref}>Choose a provider</Link>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
