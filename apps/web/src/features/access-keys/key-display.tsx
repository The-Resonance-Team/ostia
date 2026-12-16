import { Badge } from '@/components/ui/badge';
import { CardTitle } from '@/components/ui/card';
import { ProviderLogo } from '@/components/provider-logo';
import { KeyRound } from 'lucide-react';
import type { AccessKeySummary, FlowDefinition, R2KeyPermission } from '@ostia/contracts';

export const keyPermissionLabels: Record<R2KeyPermission, string> = {
  read: 'Read objects',
  'read-write': 'Read and write objects',
};

export function flowMode(definition: FlowDefinition) {
  if (definition.credential === 'oauth-grant') return 'OAuth grant';
  if (definition.credential === 'ai-inference-key') return 'AI Inference key';
  return definition.mode === 'balanced' ? 'Balanced Direct key' : 'Single-account Direct key';
}

export function FlowIdentity({
  definition,
  description,
}: {
  definition: FlowDefinition;
  description: string;
}) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      {definition.provider ? (
        <ProviderLogo provider={definition.provider} />
      ) : (
        // Same box as a provider logo: flows without one still line up.
        <span
          aria-hidden
          className="bg-provider-logo text-muted-foreground grid size-10 shrink-0 place-items-center rounded-lg border"
        >
          <KeyRound className="size-5" />
        </span>
      )}
      <div className="min-w-0">
        <CardTitle className="text-base">{definition.label}</CardTitle>
        <p className="mt-1 text-xs text-muted-foreground">{description}</p>
      </div>
    </div>
  );
}

export function keyStatus(key: AccessKeySummary, now: number) {
  if (key.revokedAt) return 'Revoked';
  if (key.revocation === 'failed-provider') return 'Revocation failed';
  if (key.revocation === 'pending-provider') return 'Revocation pending';
  if (key.policy?.status === 'retired') return 'Retired';
  if (Date.parse(key.expiresAt) <= now) return 'Expired';
  if (key.type === 'gateway' && key.policy?.status === 'disabled') return 'Suspended';
  return 'Active';
}

export function keyService(key: AccessKeySummary) {
  return (
    key.flowLabel ??
    (key.type === 'r2'
      ? 'Cloudflare R2'
      : key.operation === 'search'
        ? 'Web Search'
        : 'Documentation Search')
  );
}

export function keyScope(key: AccessKeySummary) {
  if (key.type === 'r2') return `${key.account} / ${key.bucket}`;
  if (key.allAccounts) return 'Full accounts';
  return key.accounts.map(({ account }) => account).join(', ');
}

export function futureExpiration(value: FormDataEntryValue | null) {
  if (typeof value !== 'string' || !value) return;
  const date = new Date(value);
  if (date.getTime() > Date.now()) return date.toISOString();
}

export function StatusBadge({ status }: { status: string }) {
  return (
    <Badge
      variant={
        status === 'Active' ? 'default' : status === 'Revocation failed' ? 'destructive' : 'outline'
      }
    >
      {status}
    </Badge>
  );
}

export function KeyDate({ value, full }: { value: string; full?: boolean }) {
  return (
    <time dateTime={value} suppressHydrationWarning>
      {full ? new Date(value).toLocaleString() : new Date(value).toLocaleDateString()}
    </time>
  );
}
