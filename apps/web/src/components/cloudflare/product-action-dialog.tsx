'use client';

import { useState } from 'react';
import type { CloudflareActionResult, CloudflareProductId } from '@ostia/contracts';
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
import { runCloudflareProductAction } from '@/lib/control-api';

type ActionField = {
  readonly name: string;
  readonly label: string;
  readonly required?: boolean;
  readonly numeric?: boolean;
};

/** The fields one product action accepts; nothing is guessed past the API. */
function fieldsFor(product: CloudflareProductId, action: string): readonly ActionField[] {
  if (action === 'delete' || action === 'delete-record') return [];
  switch (`${product}.${action}`) {
    case 'd1.create':
      return [{ name: 'name', label: 'Database name', required: true }];
    case 'kv.create':
      return [{ name: 'title', label: 'Namespace title', required: true }];
    case 'queues.create':
      return [{ name: 'queue_name', label: 'Queue name', required: true }];
    case 'vectorize.create':
      return [
        { name: 'name', label: 'Index name', required: true },
        { name: 'dimensions', label: 'Dimensions', numeric: true },
      ];
    case 'workers-ai.run':
      return [
        { name: 'model', label: 'Model', required: true },
        { name: 'prompt', label: 'Prompt', required: true },
      ];
    case 'dns.create-record':
      return [
        { name: 'type', label: 'Record type', required: true },
        { name: 'name', label: 'Record name', required: true },
        { name: 'content', label: 'Record content', required: true },
      ];
    default:
      return [];
  }
}

/** Actions that address one existing resource by id. */
function needsResource(action: string): boolean {
  return action === 'delete' || action === 'delete-record';
}

/**
 * Runs one product action and shows its answer.
 *
 * The dialog is generic on purpose: each product owns its endpoint and its
 * validation server-side, so the form only collects the fields the action
 * declares and never shapes a provider request itself.
 */
export function ProductActionDialog({
  product,
  action,
  resourceId,
  onClose,
}: {
  product: CloudflareProductId;
  action: string | undefined;
  resourceId?: string;
  onClose: () => void;
}) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [target, setTarget] = useState(resourceId ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [result, setResult] = useState<CloudflareActionResult>();
  const fields = action ? fieldsFor(product, action) : [];
  const open = action !== undefined;

  const close = () => {
    setValues({});
    setTarget('');
    setError(undefined);
    setResult(undefined);
    onClose();
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!action) return;
    setBusy(true);
    setError(undefined);
    const input: Record<string, unknown> = {};
    for (const field of fields) {
      const raw = values[field.name] ?? '';
      if (raw === '') continue;
      input[field.name] = field.numeric ? Number(raw) : raw;
    }
    try {
      setResult(
        await runCloudflareProductAction(product, {
          action,
          ...(needsResource(action) && target !== '' && { resourceId: target }),
          ...(Object.keys(input).length > 0 && { input }),
        }),
      );
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unknown error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (!next ? close() : undefined)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {product} · {action}
          </DialogTitle>
          <DialogDescription>
            Runs one product-owned action through the Cloudflare API of the connected account.
          </DialogDescription>
        </DialogHeader>
        <form className="space-y-3" onSubmit={submit}>
          {action && needsResource(action) && (
            <div className="space-y-1.5">
              <Label htmlFor="action-resource">Resource ID</Label>
              <Input
                id="action-resource"
                required
                value={target}
                onChange={(event) => setTarget(event.target.value)}
              />
            </div>
          )}
          {fields.map((field) => (
            <div key={field.name} className="space-y-1.5">
              <Label htmlFor={`action-${field.name}`}>{field.label}</Label>
              <Input
                id={`action-${field.name}`}
                required={field.required}
                type={field.numeric ? 'number' : 'text'}
                value={values[field.name] ?? ''}
                onChange={(event) =>
                  setValues((current) => ({ ...current, [field.name]: event.target.value }))
                }
              />
            </div>
          ))}
          {error && <p className="text-destructive text-xs">{error}</p>}
          {result && (
            <pre className="bg-muted/40 max-h-48 overflow-auto rounded p-2 text-xs">
              {JSON.stringify(result.detail ?? result, null, 2)}
            </pre>
          )}
          <DialogFooter>
            <Button type="submit" disabled={busy}>
              {busy ? 'Running…' : 'Run action'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
