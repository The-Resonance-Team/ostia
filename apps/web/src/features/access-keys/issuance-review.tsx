import Link from 'next/link';
import { KeyRound } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { manageKeysHref } from '@/lib/access-key-links';
import { scopedHref } from '@/lib/control-links';

export function IssuanceReview({
  fields,
  flowId,
  error,
  working,
  canIssue,
  nextField,
}: {
  fields: { label: string; value?: string }[];
  flowId?: string;
  error: string;
  working: boolean;
  canIssue: boolean;
  nextField?: string;
}) {
  return (
    <Card className="gap-4 py-4 sm:py-5 lg:sticky lg:top-20">
      <CardHeader className="px-4 sm:px-5">
        <CardTitle className="text-base">Review access</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 px-4 sm:px-5">
        <dl className="divide-y text-sm">
          {fields
            .filter(({ value }) => Boolean(value))
            .map(({ label, value }) => (
              <div
                key={label}
                className="grid grid-cols-[minmax(5rem,0.8fr)_minmax(0,1fr)] gap-3 py-2 first:pt-0 last:pb-0"
              >
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="break-words font-medium">{value}</dd>
              </div>
            ))}
        </dl>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}{' '}
            <Link className="underline" href={scopedHref(manageKeysHref, { flow: flowId })}>
              View Flows
            </Link>
          </p>
        )}
        <div className="space-y-2 border-t pt-4">
          <Button type="submit" className="w-full" disabled={working || !canIssue}>
            <KeyRound /> {working ? 'Issuing key…' : 'Issue access key'}
          </Button>
          <p className="text-xs text-muted-foreground">
            {nextField ??
              (canIssue
                ? 'The secret is shown once after issuance.'
                : 'Review the issuance requirements.')}
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
