'use client';

import { useState } from 'react';
import type { AccessKeyIssued, AccessKeySummary } from '@ostia/contracts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { revokeAccessKey, rotateAccessKey } from './api';
import { futureExpiration, keyService } from './key-display';
import { KeyDetails } from './key-details';
import { IssuedKey } from './issued-key';

export function ManageKey({
  accessKey,
  status,
  close,
  onChanged,
  currentFlowId,
}: {
  accessKey: AccessKeySummary;
  status: string;
  close: () => void;
  onChanged: () => void;
  currentFlowId?: string;
}) {
  const [action, setAction] = useState<'rotate' | 'revoke'>();
  const [issued, setIssued] = useState<AccessKeyIssued>();
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (working || !action) return;
    const expiresAt = futureExpiration(new FormData(event.currentTarget).get('expiresAt'));
    if (action === 'rotate' && !expiresAt) {
      setError('Choose an expiration in the future.');
      return;
    }
    setWorking(true);
    setError('');
    try {
      if (action === 'rotate' && expiresAt)
        setIssued(await rotateAccessKey(accessKey.id, expiresAt));
      else await revokeAccessKey(accessKey.id);
      setAction(undefined);
      if (action === 'revoke') close();
      onChanged();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not update the key');
    } finally {
      setWorking(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !working) close();
      }}
    >
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
        showCloseButton={!working}
      >
        <DialogHeader>
          <DialogTitle>{issued ? 'Replacement key issued' : accessKey.label}</DialogTitle>
          <DialogDescription>
            {keyService(accessKey)} ·{' '}
            {accessKey.type === 'r2' ? 'Provider-issued' : 'Control-issued'}
          </DialogDescription>
        </DialogHeader>
        {issued ? (
          <IssuedKey result={issued} close={close} />
        ) : (
          <>
            <KeyDetails
              accessKey={accessKey}
              status={status}
              close={close}
              currentFlowId={currentFlowId}
            />
            {action ? (
              <form className="space-y-4 border-t pt-4" onSubmit={submit}>
                {action === 'rotate' ? (
                  <div className="space-y-1.5">
                    <Label htmlFor="rotation-expiration">New expiration (local time)</Label>
                    <Input
                      id="rotation-expiration"
                      name="expiresAt"
                      required
                      type="datetime-local"
                    />
                  </div>
                ) : (
                  <p className="text-sm">
                    Revoke this key? Applications using it will lose access.
                  </p>
                )}
                {error && (
                  <p role="alert" className="text-sm text-destructive">
                    {error}
                  </p>
                )}
                <DialogFooter>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={working}
                    onClick={() => {
                      setAction(undefined);
                      setError('');
                    }}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    variant={action === 'revoke' ? 'destructive' : 'default'}
                    disabled={working}
                  >
                    {working ? 'Working…' : action === 'rotate' ? 'Rotate key' : 'Confirm revoke'}
                  </Button>
                </DialogFooter>
              </form>
            ) : (
              !accessKey.revokedAt && (
                <DialogFooter>
                  <Button variant="outline" onClick={() => setAction('revoke')}>
                    {accessKey.revocation ? 'Retry revocation' : 'Revoke key'}
                  </Button>
                  {accessKey.flowId && accessKey.policy?.status === 'enabled' && (
                    <Button onClick={() => setAction('rotate')}>Rotate key</Button>
                  )}
                </DialogFooter>
              )
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
