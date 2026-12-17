'use client';

import { useCallback, useId, useState } from 'react';
import type { OracleScope } from '@ostia/contracts';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useApiResource } from '@/hooks/use-api-resource';
import { fetchOracleDefaults, updateOracleDefaults } from '@/features/connections/api';

export function OracleCloudDefaults({
  account,
  onChanged,
}: {
  account: string;
  onChanged: () => void;
}) {
  const load = useCallback(
    (signal: AbortSignal) => fetchOracleDefaults(account, signal),
    [account],
  );
  const { resource, reload } = useApiResource(load);
  if (resource.status === 'loading') return null;
  if (resource.status === 'error')
    return (
      <Button variant="outline" onClick={reload}>
        Retry loading OCI defaults
      </Button>
    );
  if (!resource.data) return null;
  const defaults = resource.data;
  return (
    <OracleDefaultsForm
      key={`${account}/${defaults.region}/${defaults.compartment}`}
      account={account}
      defaults={defaults}
      onChanged={() => {
        reload();
        onChanged();
      }}
    />
  );
}

function OracleDefaultsForm({
  account,
  defaults,
  onChanged,
}: {
  account: string;
  defaults: OracleScope;
  onChanged: () => void;
}) {
  const id = useId();
  const [rotate, setRotate] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const value = (name: string) => String(form.get(name) ?? '').trim();
    setBusy(true);
    setNotice('');
    setError('');
    try {
      await updateOracleDefaults({
        account,
        oracleRegion: value('region'),
        oracleCompartmentId: value('compartment'),
        ...(rotate && {
          signingKey: {
            oracleUserOcid: value('user'),
            oracleFingerprint: value('fingerprint'),
            oraclePrivateKey: value('key'),
          },
        }),
      });
      setRotate(false);
      setNotice('Account defaults saved.');
      onChanged();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not save account defaults.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>Oracle Cloud account defaults</CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="mb-4 text-sm">
          <dt className="text-muted-foreground">Tenancy OCID</dt>
          <dd className="break-all">{defaults.tenancy}</dd>
        </dl>
        <form onSubmit={submit}>
          <fieldset disabled={busy} className="grid min-w-0 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-region`}>Default region</Label>
              <Input id={`${id}-region`} name="region" defaultValue={defaults.region} required />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-compartment`}>Default compartment OCID</Label>
              <Input
                id={`${id}-compartment`}
                name="compartment"
                placeholder="Tenancy root"
                defaultValue={defaults.compartment === defaults.tenancy ? '' : defaults.compartment}
              />
            </div>
            <div className="sm:col-span-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-expanded={rotate}
                onClick={() => setRotate(!rotate)}
              >
                {rotate ? 'Keep current signing key' : 'Replace account signing key'}
              </Button>
            </div>
            {rotate && (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor={`${id}-user`}>User OCID</Label>
                  <Input id={`${id}-user`} name="user" required />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={`${id}-fingerprint`}>API key fingerprint</Label>
                  <Input id={`${id}-fingerprint`} name="fingerprint" required />
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor={`${id}-key`}>OCI private key (PEM)</Label>
                  <Textarea
                    id={`${id}-key`}
                    name="key"
                    autoComplete="off"
                    spellCheck={false}
                    required
                  />
                </div>
              </>
            )}
            <div>
              <Button size="sm">{busy ? 'Saving…' : 'Save account defaults'}</Button>
            </div>
          </fieldset>
          {error && (
            <p role="alert" className="mt-3 text-sm text-destructive">
              {error}
            </p>
          )}
          {notice && (
            <p role="status" className="mt-3 text-sm text-muted-foreground">
              {notice}
            </p>
          )}
        </form>
      </CardContent>
    </Card>
  );
}
