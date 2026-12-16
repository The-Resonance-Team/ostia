'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Activity, ArrowLeft, Pencil, Trash2, UserRound } from 'lucide-react';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { deleteAccount, updateAccount, type AccountSummary } from '@/lib/control-api';
import { providerDetailHref } from '@/lib/control-links';
import { providerLabel } from '@/lib/operations-display';

export function AccountSection({
  account,
  displayName = account.account,
  onDeleted,
  onRename,
}: {
  account: AccountSummary;
  displayName?: string;
  onDeleted: () => void;
  onRename: (account: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [label, setLabel] = useState(account.account);
  const [email, setEmail] = useState(account.email ?? '');
  const [note, setNote] = useState(account.note ?? '');
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const deleteButton = useRef<HTMLButtonElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const firstField = useRef<HTMLInputElement>(null);
  const returnFocusToEdit = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const isDefault = account.account === 'default';
  const details = [account.account, account.email, account.note].filter(
    (detail) => detail && detail !== displayName,
  );

  useEffect(() => {
    if (editing) {
      firstField.current?.focus();
    } else if (returnFocusToEdit.current) {
      returnFocusToEdit.current = false;
      editButton.current?.focus();
    }
  }, [editing]);

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unknown error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="account-heading" className="space-y-3">
      <header className="space-y-2">
        <Button asChild variant="ghost" size="sm" className="text-muted-foreground -ml-2.5">
          <Link href={providerDetailHref(account.provider)}>
            <ArrowLeft aria-hidden /> All accounts
          </Link>
        </Button>
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <div className="flex min-w-0 flex-1 basis-40 items-center gap-3">
            <div className="bg-card text-primary flex size-10 shrink-0 items-center justify-center rounded-lg border">
              <UserRound className="size-5" aria-hidden />
            </div>
            <div className="min-w-0 [overflow-wrap:anywhere]">
              <h2
                id="account-heading"
                className="text-xl leading-tight font-semibold tracking-tight"
              >
                {displayName}
              </h2>
              {details.length > 0 && (
                <p className="text-muted-foreground mt-1 text-sm">{details.join(' · ')}</p>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild size="sm" variant="ghost">
              <Link
                href={providerDetailHref(account.provider, {
                  tab: 'accounts',
                  account: account.account,
                  activity: '1',
                })}
              >
                <Activity aria-hidden /> Account activity
              </Link>
            </Button>
            {!editing && (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  ref={editButton}
                  disabled={busy}
                  onClick={() => {
                    setLabel(account.account);
                    setEmail(account.email ?? '');
                    setNote(account.note ?? '');
                    setError(null);
                    returnFocusToEdit.current = true;
                    setEditing(true);
                  }}
                >
                  <Pencil aria-hidden /> Edit account
                </Button>
                {!isDefault && (
                  <Button
                    size="icon"
                    variant="ghost"
                    className="text-muted-foreground hover:text-destructive size-8"
                    aria-label="Delete account"
                    title="Delete account"
                    ref={deleteButton}
                    disabled={busy}
                    onClick={() => setConfirmDelete(true)}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                )}
              </>
            )}
          </div>
        </div>
      </header>
      {editing && (
        <form
          aria-label="Edit account"
          className="bg-card grid gap-3 rounded-lg border p-4 sm:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!label.trim() || busy) return;
            void run(async () => {
              const updated = await updateAccount({
                provider: account.provider,
                account: account.account,
                ...(label.trim() !== account.account ? { renameTo: label.trim() } : {}),
                email: email.trim() || null,
                note: note.trim() || null,
              });
              setEditing(false);
              onRename(updated.account);
            });
          }}
        >
          <div className="min-w-0 space-y-2">
            <Label htmlFor="edit-account-label">Account label</Label>
            <Input
              id="edit-account-label"
              ref={isDefault ? undefined : firstField}
              disabled={isDefault}
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              required
            />
          </div>
          <div className="min-w-0 space-y-2">
            <Label htmlFor="edit-account-email">Email</Label>
            <Input
              id="edit-account-email"
              ref={isDefault ? firstField : undefined}
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </div>
          <div className="min-w-0 space-y-2 sm:col-span-2">
            <Label htmlFor="edit-account-note">Note</Label>
            <Input
              id="edit-account-note"
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
          <div className="flex flex-wrap gap-2 sm:col-span-2">
            <Button type="submit" size="sm" disabled={busy || !label.trim()}>
              Save account
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setEditing(false)}
              disabled={busy}
            >
              Cancel
            </Button>
          </div>
        </form>
      )}
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        returnFocusRef={deleteButton}
        title="Delete account?"
        desc={`Delete "${account.account}" from ${providerLabel(account.provider)} and remove its stored credentials. Resources at the provider are retained.`}
        destructive
        confirmText="Delete account"
        handleConfirm={() => {
          setConfirmDelete(false);
          void run(async () => {
            await deleteAccount(account.provider, account.account);
            onDeleted();
          });
        }}
      />
    </section>
  );
}
