import Link from 'next/link';
import type { AccessKeyAccount, FlowDefinition } from '@ostia/contracts';
import { scopedHref } from '@/lib/control-links';

export function GatewayAccounts({
  definition,
  candidates,
  allowed,
  allAccounts,
  onModeChange,
  onToggle,
}: {
  definition: FlowDefinition;
  candidates: AccessKeyAccount[];
  allowed: string[];
  allAccounts: boolean;
  onModeChange: (allAccounts: boolean) => void;
  onToggle: (id: string, checked: boolean) => void;
}) {
  if (!candidates.length)
    return (
      <Link
        className="text-sm text-primary hover:underline"
        href={scopedHref('/connections/providers', {
          provider: definition.provider,
          capability: definition.capability,
        })}
      >
        Connect an account for this operation
      </Link>
    );

  return (
    <fieldset className="space-y-3">
      <legend className="mb-2 text-sm font-medium">Account scope</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {[
          {
            value: false,
            label: 'Selected accounts',
            description: 'Only the accounts you select.',
          },
          {
            value: true,
            label: 'Full accounts',
            description: 'Includes eligible accounts added later.',
          },
        ].map(({ value, label, description }) => (
          <label
            key={label}
            className="flex cursor-pointer items-start gap-2 rounded-md border p-3 has-[:checked]:border-primary/60"
          >
            <input
              type="radio"
              name="account-scope"
              className="mt-1 accent-primary"
              checked={allAccounts === value}
              onChange={() => onModeChange(value)}
            />
            <span>
              <span className="block text-sm font-medium">{label}</span>
              <span className="text-xs text-muted-foreground">{description}</span>
            </span>
          </label>
        ))}
      </div>
      {!allAccounts && (
        <div className="divide-y rounded-md border">
          {candidates.map(({ id, account }) => (
            <label key={id} className="flex cursor-pointer items-center gap-2 px-3 py-2.5 text-sm">
              <input
                type="checkbox"
                className="accent-primary"
                checked={allowed.includes(id)}
                disabled={allowed.length >= 25 && !allowed.includes(id)}
                onChange={(event) => onToggle(id, event.target.checked)}
              />
              <span className="break-all">{account}</span>
            </label>
          ))}
        </div>
      )}
    </fieldset>
  );
}
