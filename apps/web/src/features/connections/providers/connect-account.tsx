'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import type { ProviderName } from '@ostia/contracts';
import { ApiErrorState } from '@/components/api-state';
import { ScopeSelect } from '@/components/scope-select';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { createAccount } from '@/lib/control-api';
import { credentialsScopeHref } from '@/lib/control-links';
import { serviceProduct } from '@/lib/service-catalog';
import { accountHref, type ConnectionDirectory } from '../model';

export function ConnectAccount({
  directory,
  provider,
  initialCapability,
  reload,
}: {
  directory: ConnectionDirectory;
  provider: ProviderName;
  initialCapability?: string;
  reload: () => void;
}) {
  const router = useRouter();
  const services = [
    ...new Map(
      directory.connections
        .filter((item) => item.provider === provider && item.fields.length)
        .map(({ capability }) => [capability, serviceProduct(provider, capability).name]),
    ).entries(),
  ];
  const [capability, setCapability] = useState(
    services.some(([value]) => value === initialCapability) ? initialCapability! : 'later',
  );
  const [label, setLabel] = useState('');
  const [labelEdited, setLabelEdited] = useState(false);
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const account = label.trim();
  const reserved = account === '__meta' || account === '__proto__';
  const nextService = services.find(([value]) => value === capability)?.[0];

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !account || reserved) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError(undefined);
    try {
      const created = await createAccount({
        provider,
        account,
        email: email.trim() || undefined,
        note: String(form.get('note')).trim() || undefined,
      });
      const href = accountHref(created);
      reload();
      router.push(
        nextService ? credentialsScopeHref({ ...created, capability: nextService }, href) : href,
      );
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not add the account');
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Connect account</CardTitle>
      </CardHeader>
      <CardContent>
        <form className="grid gap-4 sm:grid-cols-2" onSubmit={submit}>
          <div className="space-y-1.5">
            <Label htmlFor="connect-account">Account label</Label>
            <Input
              id="connect-account"
              name="account"
              maxLength={64}
              required
              placeholder="e.g. personal"
              value={label}
              aria-invalid={reserved}
              onChange={(event) => {
                setLabelEdited(true);
                setLabel(event.target.value);
              }}
            />
            {reserved && (
              <p role="alert" className="text-destructive text-xs">
                Use a different account label.
              </p>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="connect-email">Email (optional)</Label>
            <Input
              id="connect-email"
              name="email"
              type="email"
              value={email}
              onChange={(event) => {
                const value = event.target.value;
                setEmail(value);
                if (!labelEdited) setLabel(value.slice(0, 64));
              }}
            />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="connect-note">Note (optional)</Label>
            <Input id="connect-note" name="note" />
          </div>
          {services.length > 0 && (
            <div className="sm:col-span-2">
              <ScopeSelect
                id="connect-service"
                label="Service to configure first (optional)"
                value={capability}
                onChange={setCapability}
                options={[
                  { value: 'later', label: 'Choose after adding the account' },
                  ...services.map(([value, name]) => ({ value, label: name })),
                ]}
              />
            </div>
          )}
          {error && (
            <div className="sm:col-span-2">
              <ApiErrorState message={error} />
            </div>
          )}
          <div>
            <Button disabled={busy || !account || reserved}>
              {busy ? 'Adding account…' : 'Add account'}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
