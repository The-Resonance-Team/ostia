'use client';

import { useCallback, useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useApiResource } from '@/hooks/use-api-resource';
import { fetchOraclePublishPreview, publishOracleNotification } from '@/features/connections/api';

export function OracleCloudPublish({ account, topicId }: { account: string; topicId: string }) {
  const id = useId();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [delivery, setDelivery] = useState('');
  const load = useCallback(
    (signal: AbortSignal) => fetchOraclePublishPreview(account, signal),
    [account],
  );
  const { resource, pending, reload } = useApiResource(load);
  const candidate =
    resource.status === 'ready'
      ? resource.data.candidates.find(
          (entry) => entry.provider === 'oracle-cloud' && entry.account === account,
        )
      : undefined;
  const eligible = !pending && candidate?.status === 'selected';
  const reason = pending
    ? 'Checking publish allowance…'
    : resource.status === 'error'
      ? 'Publish readiness is unavailable.'
      : candidate?.status === 'unknown-quota'
        ? 'Publishing requires measured OCI free allowance.'
        : candidate?.status === 'exhausted' || candidate?.status === 'blocked'
          ? 'The free Notifications allowance is exhausted.'
          : 'This account is currently unavailable for publishing.';
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!eligible || busy || !message.trim()) return;
    setBusy(true);
    setError('');
    setDelivery('');
    try {
      const response = await publishOracleNotification(account, topicId, message);
      if (!response.delivery)
        throw new Error(response.detail ?? 'OCI did not return a message ID.');
      setDelivery(response.delivery);
      setMessage('');
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : 'Could not publish to the Notifications topic.',
      );
    } finally {
      setBusy(false);
      reload();
    }
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>Publish notification</CardTitle>
      </CardHeader>
      <CardContent>
        <form className="space-y-3" onSubmit={submit}>
          <p className="break-all text-xs text-muted-foreground">{topicId}</p>
          {!eligible && (
            <p role="status" className="text-sm text-muted-foreground">
              {reason}
            </p>
          )}
          {!eligible && !pending && (
            <Button type="button" size="sm" variant="outline" onClick={reload}>
              Refresh publish readiness
            </Button>
          )}
          <div className="space-y-1.5">
            <Label htmlFor={id}>Message to topic subscribers</Label>
            <Textarea
              id={id}
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              required
              disabled={busy}
              maxLength={4096}
            />
          </div>
          <Button size="sm" disabled={!eligible || busy || !message.trim()}>
            {busy ? 'Publishing…' : 'Publish to topic'}
          </Button>
          {delivery && (
            <p role="status" className="break-all text-sm">
              OCI accepted the message. Message ID {delivery}
            </p>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </form>
      </CardContent>
    </Card>
  );
}
