'use client';

import { useCallback, useState } from 'react';
import type {
  CloudflareProductCatalog,
  R2AccessKeyIssued,
  R2AccessKeySummary,
  R2BucketPolicy,
  R2BucketRun,
  R2Jurisdiction,
  R2KeyPermission,
} from '@ostia/contracts';
import { ApiErrorState, ApiLoadingState } from '@/components/api-state';
import { StatusPill, type StatusTone } from '@/components/status-pill';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useApiResource } from '@/hooks/use-api-resource';
import {
  fetchR2BucketPolicy,
  fetchR2BucketRun,
  fetchR2Keys,
  issueR2Key,
  reconcileR2BucketRun,
  revokeR2Key,
  rotateR2Key,
  startR2BucketRun,
} from '@/lib/control-api';
import { r2PathState } from './products-model';

const JURISDICTIONS: readonly R2Jurisdiction[] = ['default', 'eu', 'us', 'fedramp'];

type KeyForm = {
  bucket: string;
  jurisdiction: R2Jurisdiction;
  permission: R2KeyPermission;
  label: string;
  expiresAt: string;
};

/** A datetime-local value a month out, in the browser's local time. */
function defaultExpiry(): string {
  const date = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function emptyForm(): KeyForm {
  return {
    bucket: '',
    jurisdiction: 'default',
    permission: 'read',
    label: 'Ostia R2 key',
    expiresAt: defaultExpiry(),
  };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'Unknown error';
}

const runTone: Readonly<Record<R2BucketRun['status'], StatusTone>> = {
  running: 'warning',
  completed: 'good',
  compensating: 'warning',
  compensated: 'good',
  unresolved: 'danger',
  failed: 'danger',
};

/** The shared key fields of the issue and bucket-run forms. */
function R2KeyFields({
  prefix,
  value,
  onChange,
}: {
  prefix: string;
  value: KeyForm;
  onChange: (next: KeyForm) => void;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-1.5 sm:col-span-2">
        <Label htmlFor={`${prefix}-bucket`}>Bucket</Label>
        <Input
          id={`${prefix}-bucket`}
          placeholder="my-bucket"
          required
          value={value.bucket}
          onChange={(event) => onChange({ ...value, bucket: event.target.value })}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${prefix}-jurisdiction`}>Jurisdiction</Label>
        <Select
          value={value.jurisdiction}
          onValueChange={(next) => onChange({ ...value, jurisdiction: next as R2Jurisdiction })}
        >
          <SelectTrigger id={`${prefix}-jurisdiction`} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {JURISDICTIONS.map((entry) => (
              <SelectItem key={entry} value={entry}>
                {entry}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${prefix}-permission`}>Permission</Label>
        <Select
          value={value.permission}
          onValueChange={(next) => onChange({ ...value, permission: next as R2KeyPermission })}
        >
          <SelectTrigger id={`${prefix}-permission`} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="read">read</SelectItem>
            <SelectItem value="read-write">read-write</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${prefix}-label`}>Label</Label>
        <Input
          id={`${prefix}-label`}
          required
          value={value.label}
          onChange={(event) => onChange({ ...value, label: event.target.value })}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${prefix}-expires`}>Expires at</Label>
        <Input
          id={`${prefix}-expires`}
          required
          type="datetime-local"
          value={value.expiresAt}
          onChange={(event) => onChange({ ...value, expiresAt: event.target.value })}
        />
      </div>
    </div>
  );
}

/** The R2 product panel: path states, key book, policy lookup and bucket Runs. */
export function R2Panel({ catalog }: { catalog?: CloudflareProductCatalog }) {
  const existing = r2PathState(catalog, 'existing-bucket');
  const provisioning = r2PathState(catalog, 'new-bucket');

  const loadKeys = useCallback((signal: AbortSignal) => fetchR2Keys(signal), []);
  const keys = useApiResource(loadKeys);

  const [issueOpen, setIssueOpen] = useState(false);
  const [issueForm, setIssueForm] = useState<KeyForm>(emptyForm);
  const [issueBusy, setIssueBusy] = useState(false);
  const [issueError, setIssueError] = useState<string>();
  const [issued, setIssued] = useState<R2AccessKeyIssued>();

  const [revokeTarget, setRevokeTarget] = useState<R2AccessKeySummary>();
  const [revokeBusy, setRevokeBusy] = useState<string>();
  const [revokeError, setRevokeError] = useState<string>();
  const [rotateBusy, setRotateBusy] = useState<string>();
  const [rotateError, setRotateError] = useState<string>();

  const [policyBucket, setPolicyBucket] = useState('');
  const [policyJurisdiction, setPolicyJurisdiction] = useState<R2Jurisdiction>('default');
  const [policyBusy, setPolicyBusy] = useState(false);
  const [policyError, setPolicyError] = useState<string>();
  const [policy, setPolicy] = useState<R2BucketPolicy>();

  const [runForm, setRunForm] = useState<KeyForm>(emptyForm);
  const [run, setRun] = useState<R2BucketRun>();
  const [runCredentials, setRunCredentials] = useState<R2AccessKeyIssued['credentials']>();
  const [runBusy, setRunBusy] = useState(false);
  const [runError, setRunError] = useState<string>();

  const submitIssue = async (event: React.FormEvent) => {
    event.preventDefault();
    setIssueBusy(true);
    setIssueError(undefined);
    try {
      const answer = await issueR2Key({
        bucket: issueForm.bucket,
        jurisdiction: issueForm.jurisdiction,
        permission: issueForm.permission,
        label: issueForm.label,
        expiresAt: new Date(issueForm.expiresAt).toISOString(),
      });
      setIssued(answer);
      setIssueOpen(false);
      setIssueForm(emptyForm());
      keys.reload();
    } catch (error) {
      setIssueError(messageOf(error));
    } finally {
      setIssueBusy(false);
    }
  };

  const revoke = async (key: R2AccessKeySummary) => {
    setRevokeBusy(key.id);
    setRevokeError(undefined);
    try {
      await revokeR2Key(key.id);
      setRevokeTarget(undefined);
    } catch (error) {
      setRevokeError(messageOf(error));
    } finally {
      setRevokeBusy(undefined);
      keys.reload();
    }
  };

  const rotate = async (key: R2AccessKeySummary) => {
    setRotateBusy(key.id);
    setRotateError(undefined);
    try {
      setIssued(await rotateR2Key(key.id));
      keys.reload();
    } catch (error) {
      setRotateError(messageOf(error));
    } finally {
      setRotateBusy(undefined);
    }
  };

  const lookupPolicy = async (event: React.FormEvent) => {
    event.preventDefault();
    setPolicyBusy(true);
    setPolicyError(undefined);
    setPolicy(undefined);
    try {
      setPolicy(
        await fetchR2BucketPolicy({
          bucket: policyBucket,
          jurisdiction: policyJurisdiction,
        }),
      );
    } catch (error) {
      setPolicyError(messageOf(error));
    } finally {
      setPolicyBusy(false);
    }
  };

  const launchRun = async (event: React.FormEvent) => {
    event.preventDefault();
    setRunBusy(true);
    setRunError(undefined);
    try {
      const launch = await startR2BucketRun({
        bucket: runForm.bucket,
        jurisdiction: runForm.jurisdiction,
        permission: runForm.permission,
        label: runForm.label,
        expiresAt: new Date(runForm.expiresAt).toISOString(),
      });
      setRun(launch.run);
      setRunCredentials(launch.credentials);
      keys.reload();
    } catch (error) {
      setRunError(messageOf(error));
    } finally {
      setRunBusy(false);
    }
  };

  const refreshRun = async () => {
    if (!run) return;
    setRunBusy(true);
    setRunError(undefined);
    try {
      setRun(await fetchR2BucketRun(run.id));
    } catch (error) {
      setRunError(messageOf(error));
    } finally {
      setRunBusy(false);
    }
  };

  const reconcileRun = async () => {
    if (!run) return;
    setRunBusy(true);
    setRunError(undefined);
    try {
      setRun(await reconcileR2BucketRun(run.id));
      keys.reload();
    } catch (error) {
      setRunError(messageOf(error));
    } finally {
      setRunBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <section aria-label="R2 issuance paths" className="rounded-lg border bg-card">
        <ul className="divide-y">
          {(
            [
              ['existing-bucket', existing],
              ['new-bucket', provisioning],
            ] as const
          ).map(([path, state]) => (
            <li key={path} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{path}</p>
                {state.reason && <p className="text-muted-foreground text-xs">{state.reason}</p>}
              </div>
              <StatusPill tone={state.status === 'enabled' ? 'good' : 'neutral'}>
                {state.status}
              </StatusPill>
            </li>
          ))}
        </ul>
      </section>

      {issued && (
        <section
          aria-label="Issued R2 key secret"
          className="border-status-warning/40 bg-status-warning/5 space-y-3 rounded-lg border p-4"
        >
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold">Copy this secret now</h2>
            <StatusPill tone="warning">shown once</StatusPill>
          </div>
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-muted-foreground text-xs">Access key ID</dt>
              <dd className="font-mono break-all">{issued.key.accessKeyId}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground text-xs">Secret access key</dt>
              <dd className="font-mono break-all">{issued.credentials.secretAccessKey}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground text-xs">Endpoint</dt>
              <dd className="font-mono break-all">{issued.credentials.endpoint}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground text-xs">Region</dt>
              <dd className="font-mono">{issued.credentials.region}</dd>
            </div>
          </dl>
          <p className="text-muted-foreground text-xs">
            The secret is not stored and cannot be shown again. Revoke the key to end it early.
          </p>
          <Button size="sm" variant="outline" type="button" onClick={() => setIssued(undefined)}>
            Done
          </Button>
        </section>
      )}

      <section aria-label="R2 access keys" className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold">Access keys</h2>
            <p className="text-muted-foreground text-xs">
              Keys are recorded by id; the secret is shown once at issue and never stored.
            </p>
          </div>
          <Button
            size="sm"
            type="button"
            disabled={existing.status !== 'enabled'}
            onClick={() => setIssueOpen(true)}
          >
            Issue key
          </Button>
        </div>
        {rotateError && <p className="text-destructive text-xs">{rotateError}</p>}
        {keys.resource.status === 'loading' && <ApiLoadingState rows={2} label="Loading R2 keys" />}
        {keys.resource.status === 'error' && (
          <ApiErrorState message={keys.resource.message} onRetry={keys.reload} />
        )}
        {keys.resource.status === 'ready' &&
          (keys.resource.data.length === 0 ? (
            <p className="text-muted-foreground text-sm">No R2 key has been issued yet.</p>
          ) : (
            <div className="rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Label</TableHead>
                    <TableHead>Bucket</TableHead>
                    <TableHead>Permission</TableHead>
                    <TableHead>Version</TableHead>
                    <TableHead>Expires</TableHead>
                    <TableHead>State</TableHead>
                    <TableHead className="text-end">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {keys.resource.data.map((key) => (
                    <TableRow key={key.id}>
                      <TableCell>{key.label}</TableCell>
                      <TableCell>
                        {key.bucket} · {key.jurisdiction}
                      </TableCell>
                      <TableCell>{key.permission}</TableCell>
                      <TableCell>v{key.keyVersion}</TableCell>
                      <TableCell>{new Date(key.expiresAt).toLocaleDateString()}</TableCell>
                      <TableCell>
                        {key.state === 'revoked' ? (
                          <StatusPill tone="neutral">revoked</StatusPill>
                        ) : key.state === 'revoke-pending' ? (
                          <StatusPill tone="danger">
                            {key.revocation ?? 'revoke pending'}
                          </StatusPill>
                        ) : key.state === 'retiring' ? (
                          <StatusPill tone="warning">retiring</StatusPill>
                        ) : (
                          <StatusPill tone="good">active</StatusPill>
                        )}
                      </TableCell>
                      <TableCell className="text-end">
                        <div className="flex justify-end gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            type="button"
                            disabled={key.state !== 'active' || rotateBusy === key.id}
                            onClick={() => rotate(key)}
                          >
                            {rotateBusy === key.id ? 'Rotating…' : 'Rotate'}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            type="button"
                            disabled={Boolean(key.revokedAt) || revokeBusy === key.id}
                            onClick={() => {
                              setRevokeError(undefined);
                              setRevokeTarget(key);
                            }}
                          >
                            {revokeBusy === key.id ? 'Revoking…' : 'Revoke'}
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ))}
      </section>

      <section aria-label="R2 bucket policy" className="space-y-2">
        <h2 className="text-sm font-semibold">Bucket policy lookup</h2>
        <form className="flex flex-wrap items-end gap-2" onSubmit={lookupPolicy}>
          <div className="space-y-1.5">
            <Label htmlFor="policy-bucket">Bucket</Label>
            <Input
              id="policy-bucket"
              required
              value={policyBucket}
              onChange={(event) => setPolicyBucket(event.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="policy-jurisdiction">Jurisdiction</Label>
            <Select
              value={policyJurisdiction}
              onValueChange={(next) => setPolicyJurisdiction(next as R2Jurisdiction)}
            >
              <SelectTrigger id="policy-jurisdiction" className="w-36">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {JURISDICTIONS.map((entry) => (
                  <SelectItem key={entry} value={entry}>
                    {entry}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button size="sm" type="submit" variant="outline" disabled={policyBusy}>
            {policyBusy ? 'Looking up…' : 'Look up'}
          </Button>
        </form>
        {policyError && <p className="text-destructive text-xs">{policyError}</p>}
        {policy && (
          <dl className="grid gap-2 rounded-lg border p-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-muted-foreground text-xs">Bucket readable</dt>
              <dd>{policy.bucketReadable ? 'yes' : 'no'}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground text-xs">Endpoint</dt>
              <dd className="font-mono break-all">{policy.endpoint}</dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-muted-foreground text-xs">Policy resource</dt>
              <dd className="font-mono break-all">{policy.policyResource}</dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-muted-foreground text-xs">Permission groups</dt>
              <dd className="mt-1 flex flex-wrap gap-2">
                {policy.permissionGroups.map((group) => (
                  <StatusPill
                    key={group.permission}
                    tone={group.state === 'available' ? 'good' : 'warning'}
                  >
                    {group.permission}: {group.state}
                  </StatusPill>
                ))}
              </dd>
            </div>
          </dl>
        )}
      </section>

      <section aria-label="R2 bucket provisioning" className="space-y-2">
        <div>
          <h2 className="text-sm font-semibold">Create bucket + key</h2>
          <p className="text-muted-foreground text-xs">
            {provisioning.status === 'enabled'
              ? 'Creates the bucket, issues the key, and compensates every provider effect if a step fails.'
              : (provisioning.reason ?? 'This provisioning path is disabled.')}
          </p>
        </div>
        <form className="space-y-3 rounded-lg border p-4" onSubmit={launchRun}>
          <R2KeyFields prefix="run" value={runForm} onChange={setRunForm} />
          <Button size="sm" type="submit" disabled={provisioning.status !== 'enabled' || runBusy}>
            {runBusy ? 'Working…' : 'Create bucket and key'}
          </Button>
        </form>
        {runError && <p className="text-destructive text-xs">{runError}</p>}
        {run && (
          <div aria-label="R2 bucket run" className="space-y-3 rounded-lg border p-4">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold">Run {run.id}</h3>
              <StatusPill tone={runTone[run.status]}>{run.status}</StatusPill>
              {run.status === 'unresolved' && (
                <StatusPill tone="danger">needs reconcile</StatusPill>
              )}
            </div>
            <p className="text-muted-foreground text-xs">
              Bucket {run.bucket} ({run.jurisdiction}) · created: {run.bucketCreated ? 'yes' : 'no'}
              {run.error ? ` · ${run.error}` : ''}
            </p>
            <ol className="space-y-1 text-xs">
              {run.steps.map((step, index) => (
                <li key={`${step.at}-${index}`}>
                  <span className="font-medium">{step.stage}</span>: {step.outcome}
                </li>
              ))}
            </ol>
            {runCredentials && (
              <div className="border-status-warning/40 bg-status-warning/5 space-y-1 rounded border p-3 text-xs">
                <p className="font-semibold">Copy this secret now</p>
                <p className="font-mono break-all">Access key ID: {runCredentials.accessKeyId}</p>
                <p className="font-mono break-all">
                  Secret access key: {runCredentials.secretAccessKey}
                </p>
                <p className="font-mono break-all">Endpoint: {runCredentials.endpoint}</p>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                type="button"
                onClick={refreshRun}
                disabled={runBusy}
              >
                Refresh run
              </Button>
              {run.status === 'unresolved' && (
                <Button size="sm" type="button" onClick={reconcileRun} disabled={runBusy}>
                  Reconcile
                </Button>
              )}
            </div>
          </div>
        )}
      </section>

      <Dialog open={issueOpen} onOpenChange={setIssueOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Issue R2 key</DialogTitle>
            <DialogDescription>
              Creates a Cloudflare token scoped to one bucket and records its id. The secret is
              returned once.
            </DialogDescription>
          </DialogHeader>
          <form className="space-y-3" onSubmit={submitIssue}>
            <R2KeyFields prefix="issue" value={issueForm} onChange={setIssueForm} />
            {issueError && <p className="text-destructive text-xs">{issueError}</p>}
            <DialogFooter>
              <Button type="submit" disabled={issueBusy}>
                {issueBusy ? 'Issuing…' : 'Issue R2 key'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(revokeTarget)}
        onOpenChange={(open) => {
          if (!open) setRevokeTarget(undefined);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Revoke this R2 key?</DialogTitle>
            <DialogDescription>
              Cloudflare deletes the token. If the provider does not confirm it, the key stays
              listed and you can retry.
            </DialogDescription>
          </DialogHeader>
          {revokeTarget && (
            <p className="text-sm">
              {revokeTarget.label} · {revokeTarget.bucket} · v{revokeTarget.keyVersion}
            </p>
          )}
          {revokeError && <p className="text-destructive text-xs">{revokeError}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setRevokeTarget(undefined)}>
              Cancel
            </Button>
            <Button
              type="button"
              disabled={Boolean(revokeBusy)}
              onClick={() => revokeTarget && void revoke(revokeTarget)}
            >
              {revokeBusy ? 'Revoking…' : 'Revoke key'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
