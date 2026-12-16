'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ShieldCheck } from 'lucide-react';
import type { CredentialVerification, InventoryQuery } from '@ostia/contracts';
import { StatusPill } from '@/components/status-pill';
import { Button } from '@/components/ui/button';
import { recordCredentialVerification } from './api';
import { connectionStatuses } from './model';
import { scopedHref } from '@/lib/control-links';
import { connectionTime } from './time';

export function CredentialCheck({
  scope,
  onChecked,
}: {
  scope: Required<InventoryQuery>;
  onChecked: () => void;
}) {
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<CredentialVerification | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setRunning(true);
    setResult(null);
    setError(null);
    try {
      setResult(await recordCredentialVerification(scope));
      onChecked();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Check failed');
    } finally {
      setRunning(false);
    }
  };
  return (
    <div className="bg-muted/30 space-y-2 rounded-md border px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" disabled={running} onClick={() => void run()}>
          <ShieldCheck /> {running ? 'Checking…' : 'Verify access'}
        </Button>
        {result && (
          <StatusPill tone={connectionStatuses[result.state].tone}>
            {connectionStatuses[result.state].label}
          </StatusPill>
        )}
        {result?.state === 'verified' && (
          <Button asChild size="sm" variant="ghost">
            <Link href={scopedHref('/inventory', scope)}>Open inventory</Link>
          </Button>
        )}
      </div>
      {result && (
        <p role="status" className="text-muted-foreground text-xs">
          {result.message} Checked {connectionTime(result.checkedAt)}.
        </p>
      )}
      {error && (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      )}
    </div>
  );
}
