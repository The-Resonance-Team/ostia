'use client';

import { useState } from 'react';
import { Download, ShieldAlert, Trash2 } from 'lucide-react';

import { ApiErrorState, ApiLoadingState } from '@/components/api-state';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { BetaRules } from '@/features/beta/beta-notice';
import { useApiResource } from '@/hooks/use-api-resource';
import {
  deleteAccount,
  fetchAccount,
  fetchAccountExport,
  requestAccountExport,
  type DeletionSummary,
  type ExportRecord,
} from '@/lib/account-api';

function download(name: string, value: unknown): void {
  const blob = new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  URL.revokeObjectURL(url);
}

/**
 * Account data for the signed-in beta user: what the beta includes, one
 * on-demand export, and the deletion request with its retention window.
 */
export function AccountDataCard() {
  const { resource, reload } = useApiResource(fetchAccount);
  const [current, setCurrent] = useState<ExportRecord>();
  const [busy, setBusy] = useState<'export' | 'download' | 'delete'>();
  const [error, setError] = useState<string>();
  const [deletion, setDeletion] = useState<DeletionSummary>();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmation, setConfirmation] = useState('');

  async function generate(): Promise<void> {
    setBusy('export');
    setError(undefined);
    try {
      setCurrent(await requestAccountExport());
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The export failed');
    } finally {
      setBusy(undefined);
    }
  }

  async function downloadCurrent(): Promise<void> {
    if (!current) return;
    setBusy('download');
    setError(undefined);
    try {
      const { document } = await fetchAccountExport(current.id);
      download(`ostia-export-${current.id}.json`, document);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The download failed');
    } finally {
      setBusy(undefined);
    }
  }

  async function remove(): Promise<void> {
    setBusy('delete');
    setError(undefined);
    try {
      const summary = await deleteAccount();
      setDeletion(summary);
      setConfirmOpen(false);
      reload();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The deletion request failed');
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle aria-level={3} className="flex items-center gap-2">
          <ShieldAlert className="text-primary size-4" /> Account data
        </CardTitle>
        <CardDescription>
          What the free beta includes, export your Workspace data, or request deletion.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {resource.status === 'loading' && <ApiLoadingState rows={2} label="Loading account" />}
        {resource.status === 'error' && (
          <ApiErrorState message={resource.message} onRetry={reload} />
        )}
        {resource.status === 'ready' && (
          <div className="space-y-2 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{resource.data.user.email}</span>
              <Badge variant="outline">Free beta</Badge>
              {resource.data.workspaces.map((workspace) => (
                <Badge key={workspace.id} variant="secondary">
                  {workspace.slug} · {workspace.role}
                </Badge>
              ))}
            </div>
            <p className="text-muted-foreground">
              Deleted data stays restorable for {resource.data.beta.retentionDays} days, then is
              purged. Exports expire after {Math.round(resource.data.beta.exportTtlSeconds / 3600)}{' '}
              hours.
            </p>
          </div>
        )}
        <BetaRules />
        {error && <p className="text-destructive text-sm">{error}</p>}
        {deletion && (
          <p className="text-sm" role="status">
            Deletion requested. Data is purged after{' '}
            {new Date(deletion.purgeAfter).toLocaleString()}.
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" onClick={() => void generate()} disabled={busy !== undefined}>
            <Download /> {busy === 'export' ? 'Generating...' : 'Generate export'}
          </Button>
          {current && (
            <Button
              variant="outline"
              onClick={() => void downloadCurrent()}
              disabled={busy !== undefined}
            >
              <Download /> {busy === 'download' ? 'Downloading...' : 'Download export'}
            </Button>
          )}
          <Button variant="destructive" onClick={() => setConfirmOpen(true)} disabled={!!deletion}>
            <Trash2 /> Delete account
          </Button>
        </div>
        <ConfirmDialog
          open={confirmOpen}
          onOpenChange={setConfirmOpen}
          title="Delete this account?"
          destructive
          confirmText="Delete account"
          isLoading={busy === 'delete'}
          disabled={confirmation !== 'delete'}
          desc="Your Workspaces stop routing and signing in immediately. The data stays restorable for the retention window, then is permanently purged."
          handleConfirm={() => void remove()}
        >
          <Input
            value={confirmation}
            onChange={(event) => setConfirmation(event.target.value)}
            placeholder="Type delete to confirm"
          />
        </ConfirmDialog>
      </CardContent>
    </Card>
  );
}
