import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

const durations = [
  { label: '1 hour', hours: 1 },
  { label: '24 hours', hours: 24 },
  { label: '7 days', hours: 168 },
];

function localExpiration(hours: number) {
  const expiration = new Date(Date.now() + hours * 60 * 60 * 1000);
  return new Date(expiration.getTime() - expiration.getTimezoneOffset() * 60 * 1000)
    .toISOString()
    .slice(0, 16);
}

export function KeySettingsFields({
  label,
  expiration,
  onLabelChange,
  onExpirationChange,
  children,
}: {
  label: string;
  expiration: string;
  onLabelChange: (value: string) => void;
  onExpirationChange: (value: string) => void;
  children?: ReactNode;
}) {
  return (
    <section aria-labelledby="key-settings-heading" className="space-y-3 border-t pt-4 sm:pt-5">
      <h2 id="key-settings-heading" className="text-sm font-semibold">
        Key details
      </h2>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor="access-key-name">Key label</Label>
          <Input
            id="access-key-name"
            name="label"
            placeholder="e.g. Media worker"
            required
            maxLength={80}
            value={label}
            onChange={(event) => onLabelChange(event.target.value)}
          />
        </div>
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor="access-key-expiration">Expiration (local time)</Label>
          <Input
            id="access-key-expiration"
            name="expiresAt"
            type="datetime-local"
            className="min-w-0"
            required
            value={expiration}
            onChange={(event) => onExpirationChange(event.target.value)}
          />
          <div aria-label="Expiration presets" className="flex flex-wrap gap-1.5">
            {durations.map((duration) => (
              <Button
                key={duration.hours}
                type="button"
                size="sm"
                variant="outline"
                className="h-7 px-2.5 text-xs"
                onClick={() => onExpirationChange(localExpiration(duration.hours))}
              >
                {duration.label}
              </Button>
            ))}
          </div>
        </div>
        {children}
      </div>
    </section>
  );
}
