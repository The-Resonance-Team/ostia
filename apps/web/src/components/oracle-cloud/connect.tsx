'use client';

import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { OracleScopeDiscovery, OracleSigningKey } from '@ostia/contracts';
import { ScopeSelect } from '@/components/scope-select';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { connectOracleAccount, discoverOracleScope } from '@/features/connections/api';
import { accountHref } from '@/features/connections/model';

const inputs = [
  ['oracleOcid', 'Tenancy OCID', 'ocid1.tenancy…'],
  ['oracleUserOcid', 'User OCID', 'ocid1.user…'],
  ['oracleFingerprint', 'API key fingerprint', 'aa:bb:…'],
  ['oracleRegion', 'Region ID', 'e.g. ap-singapore-1'],
] as const;

export function OracleCloudConnect({ reload }: { reload: () => void }) {
  const id = useId();
  const router = useRouter();
  const [account, setAccount] = useState('');
  const [key, setKey] = useState<OracleSigningKey>({
    oracleOcid: '',
    oracleUserOcid: '',
    oracleFingerprint: '',
    oracleRegion: '',
    oraclePrivateKey: '',
  });
  const [compartment, setCompartment] = useState('');
  const [discovery, setDiscovery] = useState<OracleScopeDiscovery>();
  const [busy, setBusy] = useState<'discover' | 'save'>();
  const [error, setError] = useState('');
  const ready = Object.values(key).every((value) => value.trim());
  const validAccount =
    account.trim() && !['default', '__meta', '__proto__'].includes(account.trim());

  function change(field: keyof OracleSigningKey, value: string) {
    setKey((current) => ({ ...current, [field]: value }));
    setDiscovery(undefined);
  }

  async function submit(action: 'discover' | 'save') {
    if (busy || !ready || (action === 'save' && !validAccount)) return;
    setBusy(action);
    setError('');
    const signingKey = {
      oracleOcid: key.oracleOcid.trim(),
      oracleUserOcid: key.oracleUserOcid.trim(),
      oracleFingerprint: key.oracleFingerprint.trim(),
      oracleRegion: key.oracleRegion.trim(),
      oraclePrivateKey: key.oraclePrivateKey.trim(),
    };
    try {
      if (action === 'discover') {
        setDiscovery(await discoverOracleScope(signingKey));
      } else {
        const created = await connectOracleAccount({
          ...signingKey,
          account: account.trim(),
          oracleCompartmentId: compartment.trim(),
        });
        setKey({ ...key, oraclePrivateKey: '' });
        reload();
        router.push(accountHref(created));
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not connect to Oracle Cloud.');
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Connect Oracle Cloud account</CardTitle>
      </CardHeader>
      <CardContent>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void submit('save');
          }}
        >
          <fieldset className="grid min-w-0 gap-4 sm:grid-cols-2" disabled={Boolean(busy)}>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-account`}>Account label</Label>
              <Input
                id={`${id}-account`}
                required
                maxLength={64}
                value={account}
                onChange={(event) => setAccount(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-auth`}>Authentication method</Label>
              <Input id={`${id}-auth`} value="OCI API signing key" readOnly />
            </div>
            {inputs.map(([field, label, placeholder]) => (
              <div className="space-y-1.5" key={field}>
                <Label htmlFor={`${id}-${field}`}>{label}</Label>
                <Input
                  id={`${id}-${field}`}
                  required
                  placeholder={placeholder}
                  value={key[field]}
                  onChange={(event) => change(field, event.target.value)}
                />
              </div>
            ))}
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor={`${id}-pem`}>OCI private key (PEM)</Label>
              <Textarea
                id={`${id}-pem`}
                autoComplete="off"
                spellCheck={false}
                rows={4}
                required
                value={key.oraclePrivateKey}
                onChange={(event) => change('oraclePrivateKey', event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-compartment`}>Default compartment OCID</Label>
              <Input
                id={`${id}-compartment`}
                value={compartment}
                placeholder="Tenancy root"
                onChange={(event) => setCompartment(event.target.value)}
              />
              <p className="text-muted-foreground text-xs">
                Leave blank to use the root compartment. Services can override this scope.
              </p>
            </div>
            {Boolean(discovery?.regions.length) && (
              <ScopeSelect
                id={`${id}-regions`}
                label="Subscribed regions"
                value={key.oracleRegion}
                onChange={(value) => setKey({ ...key, oracleRegion: value })}
                options={discovery!.regions.map(({ name, home }) => ({
                  value: name,
                  label: home ? `${name} (home)` : name,
                }))}
              />
            )}
            {Boolean(discovery?.compartments.length) && (
              <ScopeSelect
                id={`${id}-compartments`}
                label="Accessible compartments"
                value={compartment || 'root'}
                onChange={(value) => setCompartment(value === 'root' ? '' : value)}
                options={[
                  { value: 'root', label: 'Tenancy root' },
                  ...discovery!.compartments.map((entry) => ({
                    value: entry.id,
                    label: `${entry.name} · ${entry.id.slice(-8)}`,
                  })),
                ]}
              />
            )}
            <div className="flex flex-wrap gap-2 sm:col-span-2">
              <Button type="submit" disabled={!ready || !validAccount}>
                {busy === 'save' ? 'Connecting…' : 'Connect account'}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={!ready}
                onClick={() => void submit('discover')}
              >
                {busy === 'discover' ? 'Discovering…' : 'Discover regions and compartments'}
              </Button>
            </div>
          </fieldset>
          {discovery && (
            <div role="status" className="mt-3 text-sm text-muted-foreground">
              {discovery.regions.length} subscribed regions · {discovery.compartments.length}{' '}
              accessible compartments. {discovery.warnings.join(' ')}
            </div>
          )}
          {error && (
            <p role="alert" className="mt-3 text-sm text-destructive">
              {error}
            </p>
          )}
        </form>
      </CardContent>
    </Card>
  );
}
