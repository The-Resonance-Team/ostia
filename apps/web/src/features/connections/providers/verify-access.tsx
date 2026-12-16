'use client';

import { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import type { ProviderName } from '@ostia/contracts';
import { Button } from '@/components/ui/button';
import { verifyProviderAccess } from '../api';

export function VerifyProviderAccess({
  provider,
  onChecked,
}: {
  provider: ProviderName;
  onChecked: () => void;
}) {
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);

  async function verify() {
    setRunning(true);
    setMessage('');
    setFailed(false);
    try {
      const checks = await verifyProviderAccess(provider);
      const verified = checks.filter(({ state }) => state === 'verified').length;
      setMessage(
        checks.length
          ? `${verified}/${checks.length} service connections verified.`
          : 'No configured connections support a read-only check.',
      );
      onChecked();
    } catch (error) {
      setFailed(true);
      setMessage(error instanceof Error ? error.message : 'The access check failed.');
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        variant="outline"
        size="sm"
        type="button"
        disabled={running}
        onClick={() => void verify()}
      >
        <ShieldCheck aria-hidden /> {running ? 'Checking…' : 'Verify access'}
      </Button>
      {message && (
        <p
          role={failed ? 'alert' : 'status'}
          className={failed ? 'text-destructive text-xs' : 'text-muted-foreground text-xs'}
        >
          {message}
        </p>
      )}
    </div>
  );
}
