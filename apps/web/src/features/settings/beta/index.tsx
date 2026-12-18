'use client';

import { useCallback, useState } from 'react';
import { Download, ShieldCheck, Trash2 } from 'lucide-react';
import type { AccountDeletionState, AccountExportSummary, BetaStatus } from '@ostia/contracts';
import { ApiErrorState, ApiLoadingState } from '@/components/api-state';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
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
  cancelAccountDeletion,
  createAccountExport,
  fetchAccountDeletion,
  fetchAccountExport,
  fetchBetaStatus,
  requestAccountDeletion,
} from '@/lib/control-api';
import { ContentSection } from '../components/content-section';

type BetaData = { status: BetaStatus; deletion: AccountDeletionState | null };

/**
 * The free-beta section of Settings: the rules, the fair-use table and the
 * data controls (export, deletion request and cancel). It reads everything
 * from the API so the dashboard and the docs cannot drift.
 */
export function SettingsBeta() {
  const load = useCallback(async (signal: AbortSignal): Promise<BetaData> => {
    const [status, deletion] = await Promise.all([
      fetchBetaStatus(signal),
      fetchAccountDeletion(signal),
    ]);
    return { status, deletion };
  }, []);
  const { resource, reload } = useApiResource(load);
  const [actionError, setActionError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [latestExport, setLatestExport] = useState<AccountExportSummary>();
  const [confirmDeletion, setConfirmDeletion] = useState(false);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setActionError(undefined);
    try {
      await action();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  const exportNow = () =>
    run(async () => {
      const summary = await createAccountExport();
      const exported = await fetchAccountExport(summary.id);
      const blob = new Blob([JSON.stringify(exported, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `ostia-export-${summary.id}.json`;
      link.click();
      URL.revokeObjectURL(url);
      setLatestExport(summary);
    });

  const deleteWorkspace = () =>
    run(async () => {
      await requestAccountDeletion();
      setConfirmDeletion(false);
      reload();
    });

  const cancelDeletion = () =>
    run(async () => {
      await cancelAccountDeletion();
      reload();
    });

  return (
    <ContentSection
      title="Free beta"
      desc="What the beta includes, the fair-use limits that apply, and your data controls."
    >
      {resource.status === 'loading' && <ApiLoadingState rows={4} label="Loading beta status" />}
      {resource.status === 'error' && (
        <ApiErrorState
          title="Beta status unavailable"
          message={resource.message}
          onRetry={reload}
        />
      )}
      {resource.status === 'ready' && (
        <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
          <BetaRules status={resource.data.status} />
          <div className="space-y-5">
            <AbuseLimits status={resource.data.status} />
            <DataControls
              status={resource.data.status}
              deletion={resource.data.deletion}
              busy={busy}
              latestExport={latestExport}
              error={actionError}
              onExport={exportNow}
              onDelete={() => setConfirmDeletion(true)}
              onCancel={cancelDeletion}
            />
          </div>
        </div>
      )}
      <ConfirmDialog
        open={confirmDeletion}
        onOpenChange={setConfirmDeletion}
        title="Schedule this Workspace for deletion?"
        desc="The Workspace keeps working until the retention window ends, so you can still export or cancel. After that its data is purged."
        confirmText="Schedule deletion"
        destructive
        isLoading={busy}
        handleConfirm={deleteWorkspace}
      />
    </ContentSection>
  );
}

function BetaRules({ status }: { status: BetaStatus }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle aria-level={3} className="flex items-center gap-2">
          <ShieldCheck className="text-primary size-4" /> Beta rules
        </CardTitle>
        <CardDescription>
          {status.required
            ? 'Invite-only beta: an admin invites your email or provisions your Workspace.'
            : 'Open beta: any signed-in identity can create a Workspace.'}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <dl className="space-y-4">
          {status.rules.map((rule) => (
            <div key={rule.id} className="space-y-1">
              <dt className="text-sm font-medium">{rule.title}</dt>
              <dd className="text-muted-foreground text-sm leading-relaxed">{rule.body}</dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  );
}

function AbuseLimits({ status }: { status: BetaStatus }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle aria-level={3}>Fair-use limits</CardTitle>
        <CardDescription>Per user and per Workspace, in a fixed window.</CardDescription>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Operation</TableHead>
              <TableHead className="text-right">User</TableHead>
              <TableHead className="text-right">Workspace</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {status.abuseLimits.map((row) => (
              <TableRow key={row.operation}>
                <TableCell className="font-mono text-xs">{row.operation}</TableCell>
                <TableCell className="text-right text-xs">
                  {row.user.limit} / {shortWindow(row.user.windowSeconds)}
                </TableCell>
                <TableCell className="text-right text-xs">
                  {row.workspace.limit} / {shortWindow(row.workspace.windowSeconds)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

function DataControls({
  status,
  deletion,
  busy,
  latestExport,
  error,
  onExport,
  onDelete,
  onCancel,
}: {
  status: BetaStatus;
  deletion: AccountDeletionState | null;
  busy: boolean;
  latestExport?: AccountExportSummary;
  error?: string;
  onExport: () => void;
  onDelete: () => void;
  onCancel: () => void;
}) {
  const active = deletion?.active === true;
  return (
    <Card>
      <CardHeader>
        <CardTitle aria-level={3}>Your data</CardTitle>
        <CardDescription>
          Exports stay available for {shortWindow(status.retention.exportTtlSeconds)}; a deleted
          Workspace is purged {status.retention.deletionRetentionDays} days after the request.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={onExport} disabled={busy}>
            <Download /> Export now
          </Button>
          {active ? (
            <Button variant="outline" size="sm" onClick={onCancel} disabled={busy}>
              Cancel deletion
            </Button>
          ) : (
            <Button variant="destructive" size="sm" onClick={onDelete} disabled={busy}>
              <Trash2 /> Delete Workspace
            </Button>
          )}
        </div>
        {latestExport && (
          <p className="text-muted-foreground text-xs">
            Exported {new Date(latestExport.createdAt).toLocaleString()} ({latestExport.bytes}{' '}
            bytes, checksum {latestExport.checksum.slice(0, 12)}…).
          </p>
        )}
        {deletion && (
          <div className="space-y-1 rounded-lg border p-3 text-sm">
            <p className="flex items-center gap-2 font-medium">
              Deletion {active ? 'scheduled' : deletion.cancelledAt ? 'cancelled' : 'completed'}
              {active && (
                <Badge variant="outline">
                  purge {new Date(deletion.purgeAfter).toLocaleDateString()}
                </Badge>
              )}
            </p>
            <p className="text-muted-foreground text-xs">
              Requested {new Date(deletion.requestedAt).toLocaleString()}
              {deletion.cancelledAt
                ? `, cancelled ${new Date(deletion.cancelledAt).toLocaleString()}`
                : ''}
              .
            </p>
          </div>
        )}
        {error && <p className="text-destructive text-sm">{error}</p>}
      </CardContent>
    </Card>
  );
}

function shortWindow(seconds: number): string {
  if (seconds % 86_400 === 0) return `${seconds / 86_400}d`;
  if (seconds % 3600 === 0) return `${seconds / 3600}h`;
  if (seconds % 60 === 0) return `${seconds / 60}m`;
  return `${seconds}s`;
}
