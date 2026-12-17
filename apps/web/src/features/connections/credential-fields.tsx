'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { cloudflareConnectionHref } from '@/lib/control-links';
import type { CredentialField } from '@ostia/contracts';
import { saveServiceCredentials, shareAccountCredentials } from './api';
import { OracleScopeSummary, OracleTopicPicker } from '@/components/oracle-cloud/service-fields';

const names: Record<string, string> = {
  cloudflareAccountId: 'Cloudflare Account ID',
  cloudflareApiToken: 'Cloudflare API token',
  cloudflareR2IssuerToken: 'R2 issuer API token',
  supabaseProjectRef: 'Supabase project reference',
  supabaseAccessToken: 'Supabase access token',
  googleCloudServiceAccountKey: 'Google Cloud service account JSON',
  googleCloudProjectId: 'Project ID',
  azureTenantId: 'Tenant ID',
  azureClientId: 'Client ID',
  azureClientSecret: 'Client secret',
  azureSubscriptionId: 'Subscription ID',
  oracleOcid: 'Tenancy OCID',
  oracleUserOcid: 'User OCID',
  oracleCompartmentId: 'Compartment OCID',
  oracleRegion: 'Region',
  oracleOnsTopicId: 'Notifications topic OCID',
  oracleFingerprint: 'API key fingerprint',
  oraclePrivateKey: 'OCI private key (PEM)',
  awsAccessKeyId: 'AWS Access Key ID',
  awsSecretAccessKey: 'AWS Secret Access Key',
  awsSessionToken: 'AWS session token',
  awsRegion: 'Region',
  grafanaCloudStackId: 'Organization slug',
  grafanaCloudApiToken: 'Cloud Access Policy token',
  tursoApiToken: 'Platform API token',
  upstashApiKey: 'Developer API key',
  upstashEmail: 'Upstash account email',
  resendFrom: 'Sender',
  resendTo: 'Recipient',
};

const scopeFields = new Set([
  'awsRegion',
  'azureTenantId',
  'azureClientId',
  'azureSubscriptionId',
  'cloudflareAccountId',
  'googleCloudProjectId',
  'grafanaCloudStackId',
  'oracleOcid',
  'oracleUserOcid',
  'oracleCompartmentId',
  'oracleFingerprint',
  'oracleRegion',
  'supabaseProjectRef',
  'upstashEmail',
  'resendFrom',
  'resendTo',
  'resendSubject',
]);
function fieldLabel(field: string) {
  return (
    names[field] ??
    field.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/^./, (letter) => letter.toUpperCase())
  );
}

export function CredentialFields({
  fields,
  onChanged,
}: {
  fields: CredentialField[];
  onChanged: () => void;
}) {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [cleared, setCleared] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const changes = fields.filter(({ field }) => drafts[field] || cleared.includes(field));
  const oracleScope = fields.find((entry) => entry.oracleScope)?.oracleScope;
  const hasDraftSigner = changes.some(({ field }) =>
    ['oracleOcid', 'oracleUserOcid', 'oracleFingerprint', 'oraclePrivateKey'].includes(field),
  );
  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const scope = changes[0];
    if (busy || !scope) return;
    const { provider, account, capability } = scope;
    setBusy(true);
    setNotice('');
    setError('');
    try {
      await saveServiceCredentials({
        provider,
        account,
        capability,
        fields: changes.map(({ field }) => ({
          field,
          value: cleared.includes(field) ? '' : drafts[field],
        })),
      });
      setDrafts({});
      setCleared([]);
      setNotice('Credentials saved.');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not save the credentials');
      setBusy(false);
      return;
    }
    setBusy(false);
    onChanged();
  };
  const bundle = fields.filter(({ shareable }) => shareable);
  const firstSharedField = fields.find((entry) => entry.shared)?.field;
  const canShare =
    bundle.length > 0 &&
    bundle.every((field) => !field.required || field.configured) &&
    bundle.some(({ configured, accountShared }) => configured && !accountShared);
  async function share() {
    const source = bundle[0];
    if (!source || busy || changes.length) return;
    setBusy(true);
    setNotice('');
    setError('');
    try {
      const { provider, account, capability } = source;
      await shareAccountCredentials({ provider, account, capability });
      setNotice('Credentials shared with compatible services on this account.');
      onChanged();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The credentials could not be shared.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="space-y-3" onSubmit={submit}>
      {oracleScope && (
        <OracleScopeSummary scope={oracleScope} billing={fields[0]?.capability === 'monitoring'} />
      )}
      {fields.map(
        ({ field, configured, required, capability, source, shared, accountShared, account }) => {
          if (shared) {
            return (
              <div
                key={field}
                className="flex flex-wrap items-center justify-between gap-2 text-sm"
              >
                <span className="font-medium">{fieldLabel(field)}</span>
                {field === firstSharedField && (
                  <Link href={cloudflareConnectionHref} className="text-muted-foreground underline">
                    Manage Cloudflare tokens
                  </Link>
                )}
              </div>
            );
          }
          const remove = cleared.includes(field);
          const id = `credential-${capability}-${field}`;
          const multiline =
            field === 'oraclePrivateKey' || field === 'googleCloudServiceAccountKey';
          const credentialInput = {
            id,
            autoComplete: 'off',
            disabled: busy || remove || (field === 'oracleOcid' && accountShared),
            value: drafts[field] ?? '',
            placeholder: remove
              ? 'Will be cleared'
              : configured
                ? 'Set a new value'
                : 'Enter credential',
            onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
              setDrafts({ ...drafts, [field]: event.target.value });
            },
          };
          return (
            <div key={field} className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label htmlFor={id}>{fieldLabel(field)}</Label>
                <span className="text-muted-foreground text-xs">
                  {required ? 'Required' : 'Optional'} ·{' '}
                  {accountShared
                    ? 'From account'
                    : configured
                      ? source === 'environment'
                        ? 'From environment'
                        : 'Saved'
                      : 'Empty'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                {multiline ? (
                  <Textarea {...credentialInput} rows={4} spellCheck={false} />
                ) : (
                  <Input {...credentialInput} type={scopeFields.has(field) ? 'text' : 'password'} />
                )}
                {configured && source !== 'environment' && !accountShared && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    aria-label={`${remove ? 'Keep' : 'Clear'} ${fieldLabel(field)}`}
                    onClick={() =>
                      setCleared((previous) =>
                        remove ? previous.filter((entry) => entry !== field) : [...previous, field],
                      )
                    }
                  >
                    {remove ? 'Keep' : 'Clear'}
                  </Button>
                )}
              </div>
              {field === 'cloudflareR2IssuerToken' && (
                <p className="text-muted-foreground text-xs">
                  Set this if your R2 inventory token cannot manage Account API Tokens.
                </p>
              )}
              {field === 'oracleCompartmentId' && oracleScope && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => {
                    setDrafts({ ...drafts, oracleCompartmentId: oracleScope.tenancy });
                    setCleared(cleared.filter((entry) => entry !== field));
                  }}
                >
                  Use tenancy root
                </Button>
              )}
              {field === 'oracleOnsTopicId' && (
                <OracleTopicPicker
                  key={JSON.stringify([
                    oracleScope,
                    drafts.oracleRegion,
                    drafts.oracleCompartmentId,
                    hasDraftSigner,
                  ])}
                  account={account}
                  region={drafts.oracleRegion}
                  compartment={drafts.oracleCompartmentId}
                  disabled={
                    busy ||
                    hasDraftSigner ||
                    cleared.includes('oracleRegion') ||
                    cleared.includes('oracleCompartmentId')
                  }
                  value={drafts[field] ?? ''}
                  onChange={(value) => {
                    setDrafts({ ...drafts, [field]: value });
                    setCleared(cleared.filter((entry) => entry !== field));
                  }}
                />
              )}
              {field === 'oraclePrivateKey' &&
                fields.some((entry) => entry.field === 'oracleOcid' && entry.accountShared) && (
                  <p className="text-muted-foreground text-xs">
                    To select a service signing key, enter its user OCID, fingerprint and private
                    key together.
                  </p>
                )}
            </div>
          );
        },
      )}
      {error && (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="sm" disabled={busy || changes.length === 0}>
          {busy ? 'Working…' : 'Save credentials'}
        </Button>
        {canShare && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy || changes.length > 0}
            onClick={() => void share()}
          >
            Share with compatible services
          </Button>
        )}
        <span role="status" className="text-muted-foreground text-xs">
          {notice}
        </span>
      </div>
    </form>
  );
}
