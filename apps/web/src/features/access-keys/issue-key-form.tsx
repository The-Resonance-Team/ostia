'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import type {
  AccessKeyIssued,
  AccessKeyIssueRequest,
  AccessKeyIssuanceOptions,
  R2KeyPermission,
} from '@ostia/contracts';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { ScopeSelect } from '@/components/scope-select';
import { newKeyHref } from '@/lib/access-key-links';
import { credentialsScopeHref } from '@/lib/control-links';
import { issueAccessKey } from './api';
import { GatewayAccounts } from './gateway-accounts';
import { IssuedKeyCard } from './issued-key';
import { IssuanceReview } from './issuance-review';
import { FlowIdentity, futureExpiration, flowMode, keyPermissionLabels } from './key-display';
import { KeySettingsFields } from './key-settings-fields';
import { R2KeyFields, R2Permissions, r2Jurisdiction } from './r2-key-fields';

export type IssueKeyPrefill = { account?: string; bucket?: string; jurisdiction?: string };

type IssueScope = NonNullable<AccessKeyIssueRequest['scope']>;

export function IssueKeyForm({
  options,
  prefill,
  onIssued,
}: {
  options: AccessKeyIssuanceOptions;
  prefill: IssueKeyPrefill;
  onIssued?: () => void;
}) {
  const { definition, flow, accounts, blocker } = options;
  const native = definition.template === 'r2';
  const initialAccount = accounts.find(({ account }) => account === prefill.account);
  const [accountId, setAccountId] = useState(
    initialAccount?.id ?? (!prefill.account && accounts.length === 1 ? accounts[0].id : ''),
  );
  const [bucket, setBucket] = useState(initialAccount ? (prefill.bucket ?? '') : '');
  const [jurisdiction, setJurisdiction] = useState(
    r2Jurisdiction(initialAccount && prefill.jurisdiction),
  );
  const [newBucket, setNewBucket] = useState(false);
  const permissions = definition.permissions.filter(
    (value): value is R2KeyPermission => value === 'read' || value === 'read-write',
  );
  const [permission, setPermission] = useState<R2KeyPermission | ''>(
    permissions.includes('read') ? 'read' : '',
  );
  const [allowed, setAllowed] = useState<string[]>(
    !native && initialAccount ? [initialAccount.id] : [],
  );
  const [allAccounts, setAllAccounts] = useState(false);
  const [keyLabel, setKeyLabel] = useState('');
  const [expiration, setExpiration] = useState('');
  const [issued, setIssued] = useState<AccessKeyIssued>();
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const attempt = useRef<{ body: string; id: string }>(undefined);
  const inFlight = useRef(false);
  const account = accounts.find(({ id }) => id === accountId);
  const selectedAccounts = accounts.filter(({ id }) => allowed.includes(id));
  const existingPath = definition.paths['existing-bucket'];
  const createPath = definition.paths['new-bucket'];
  const canCreateBucket = createPath?.status === 'enabled' && account?.canCreateBucket === true;
  const path =
    !flow && canCreateBucket && (newBucket || existingPath?.status !== 'enabled')
      ? 'new-bucket'
      : 'existing-bucket';
  const bucketName = bucket.trim();
  const bucketNameValid = /^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/u.test(bucketName);
  const scope: IssueScope | undefined = native
    ? account && bucketNameValid && definition.paths[path]?.status === 'enabled'
      ? { accountId: account.id, bucket: bucketName, jurisdiction, path }
      : undefined
    : allAccounts
      ? { accounts: 'all' }
      : selectedAccounts.length
        ? { accounts: selectedAccounts.map(({ id }) => id) }
        : undefined;
  const scopeReady =
    !blocker &&
    (flow?.template === 'r2' ? existingPath?.status === 'enabled' : Boolean(flow || scope)) &&
    (!native || Boolean(permission));
  const expiresAt = futureExpiration(expiration);
  const canIssue = scopeReady && Boolean(keyLabel.trim() && expiresAt);
  const nextField = blocker
    ? undefined
    : !scopeReady
      ? native && !flow
        ? account
          ? 'Choose or enter a bucket name.'
          : 'Choose a Cloudflare account.'
        : 'Review the scope and permissions.'
      : !keyLabel.trim()
        ? 'Enter a key label.'
        : !expiresAt
          ? 'Choose a future expiration.'
          : undefined;
  const r2Scope = flow?.template === 'r2' ? flow.scope : undefined;
  const gatewayScope = flow && flow.template !== 'r2' ? flow.scope : undefined;
  const reviewFields = [
    { label: 'Issuer', value: definition.issuer === 'provider' ? 'Cloudflare' : 'Control Center' },
    ...(native
      ? [
          { label: 'Account', value: r2Scope?.account ?? account?.account },
          {
            label: path === 'new-bucket' ? 'New bucket' : 'Existing bucket',
            value: r2Scope
              ? `${r2Scope.bucket} · ${r2Scope.jurisdiction}`
              : bucketName
                ? `${bucketName} · ${jurisdiction}`
                : undefined,
          },
          { label: 'Permissions', value: permission ? keyPermissionLabels[permission] : undefined },
        ]
      : [
          { label: 'Operation', value: definition.endpoint && `POST ${definition.endpoint}` },
          {
            label: 'Accounts',
            value:
              (gatewayScope?.allAccounts ?? allAccounts)
                ? 'Full accounts'
                : (gatewayScope?.accounts ?? selectedAccounts)
                    .map((entry) => entry.account)
                    .join(', '),
          },
        ]),
    { label: 'Key label', value: keyLabel.trim() },
    { label: 'Expires', value: expiresAt ? new Date(expiresAt).toLocaleString() : undefined },
  ];
  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (inFlight.current || !canIssue) return;
    const currentExpiry = futureExpiration(expiration);
    if (!currentExpiry) {
      setError('Choose an expiration in the future.');
      return;
    }
    const selection = flow ? { flowId: flow.id } : scope ? { scope } : undefined;
    if (!selection) return;
    const input: AccessKeyIssueRequest = {
      catalogId: definition.id,
      label: keyLabel.trim(),
      expiresAt: currentExpiry,
      ...(permission && { permission }),
      ...selection,
    };
    const body = JSON.stringify(input);
    if (attempt.current?.body !== body) attempt.current = { body, id: crypto.randomUUID() };
    inFlight.current = true;
    setWorking(true);
    setError('');
    try {
      const result = await issueAccessKey(input, attempt.current.id);
      setIssued(result);
      onIssued?.();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not issue the key');
    } finally {
      inFlight.current = false;
      setWorking(false);
    }
  };

  if (issued) return <IssuedKeyCard result={issued} />;

  return (
    <form
      className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(16rem,20rem)]"
      onSubmit={submit}
    >
      <Card className="min-w-0 gap-0 py-0">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b p-4 sm:p-5">
          <FlowIdentity definition={definition} description={flow?.label ?? flowMode(definition)} />
          {!flow && (
            <Button variant="outline" size="sm" asChild>
              <Link href={newKeyHref}>Change Flow</Link>
            </Button>
          )}
        </CardHeader>
        <CardContent className="space-y-5 p-4 sm:p-5">
          {blocker && (
            <Alert>
              <AlertTitle>Issuance unavailable</AlertTitle>
              <AlertDescription>
                <p>{blocker}</p>
                {definition.status === 'enabled' && definition.provider && (
                  <Link
                    className="mt-1 text-primary hover:underline"
                    href={credentialsScopeHref({
                      provider: definition.provider,
                      capability: definition.capability,
                    })}
                  >
                    Manage connections
                  </Link>
                )}
              </AlertDescription>
            </Alert>
          )}
          {!blocker && (
            <fieldset disabled={working} className="space-y-5">
              {!flow && <h2 className="text-sm font-semibold">Access scope</h2>}
              {!flow &&
                (native ? (
                  <div className="space-y-3">
                    {canCreateBucket && existingPath?.status === 'enabled' && (
                      <ScopeSelect
                        id="access-key-resource-mode"
                        label="Bucket issuance path"
                        value={path}
                        options={[
                          { value: 'existing-bucket', label: 'Use an existing bucket' },
                          { value: 'new-bucket', label: 'Create a bucket and issue a key' },
                        ]}
                        onChange={(value) => {
                          setNewBucket(value === 'new-bucket');
                          setBucket('');
                        }}
                      />
                    )}
                    <R2KeyFields
                      accounts={accounts}
                      account={account}
                      bucket={bucket}
                      jurisdiction={jurisdiction}
                      newBucket={path === 'new-bucket'}
                      onAccountChange={(id) => {
                        setAccountId(id);
                        setBucket('');
                        setJurisdiction('default');
                        setNewBucket(false);
                      }}
                      onBucketChange={setBucket}
                      onJurisdictionChange={setJurisdiction}
                    />
                    {bucketName && !bucketNameValid && (
                      <p className="text-xs text-destructive">
                        Use a 3–64 character bucket name with lowercase letters, digits or hyphens.
                      </p>
                    )}
                  </div>
                ) : (
                  <GatewayAccounts
                    definition={definition}
                    candidates={accounts}
                    allowed={allowed}
                    allAccounts={allAccounts}
                    onModeChange={setAllAccounts}
                    onToggle={(id, checked) =>
                      setAllowed((current) =>
                        checked ? [...current, id] : current.filter((entry) => entry !== id),
                      )
                    }
                  />
                ))}
              <KeySettingsFields
                label={keyLabel}
                expiration={expiration}
                onLabelChange={setKeyLabel}
                onExpirationChange={setExpiration}
              >
                {native && (
                  <R2Permissions
                    permissions={permissions}
                    value={permission}
                    onChange={setPermission}
                  />
                )}
              </KeySettingsFields>
            </fieldset>
          )}
        </CardContent>
      </Card>
      <IssuanceReview
        fields={reviewFields}
        flowId={flow?.id}
        error={error}
        working={working}
        canIssue={canIssue}
        nextField={nextField}
      />
    </form>
  );
}
