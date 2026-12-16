'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

/**
 * The Cloudflare connect flow: paste a User API token and hand it to the
 * caller. The token is never echoed back or kept after a successful submit.
 */
export function CloudflareConnectForm({
  connected,
  saving = false,
  autoFocus = false,
  onConnect,
  onCancel,
}: {
  connected: boolean;
  saving?: boolean;
  autoFocus?: boolean;
  onConnect: (token: string) => void | Promise<void>;
  onCancel?: () => void;
}) {
  const [token, setToken] = useState('');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (autoFocus) input.current?.focus();
  }, [autoFocus]);

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const value = token.trim();
        if (saving || value === '') return;
        void Promise.resolve(onConnect(value)).then(() => setToken(''));
      }}
      className="max-w-2xl space-y-4"
    >
      <div className="space-y-1.5">
        <Label htmlFor="cloudflare-connection-token">User API token</Label>
        <Input
          ref={input}
          id="cloudflare-connection-token"
          type="password"
          autoComplete="off"
          placeholder="Paste a Cloudflare User API Token"
          value={token}
          onChange={(event) => setToken(event.target.value)}
          aria-describedby="cloudflare-token-permissions"
          required
          disabled={saving}
        />
        <p
          id="cloudflare-token-permissions"
          className="text-muted-foreground text-xs leading-relaxed"
        >
          Grant <strong>Account Settings Read</strong> to discover accounts. Add{' '}
          <strong>Account API Tokens Write</strong> when this token will issue R2 keys.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={saving || !token.trim()} type="submit">
          {saving ? 'Connecting accounts…' : connected ? 'Save token' : 'Connect accounts'}
        </Button>
        {connected && onCancel && (
          <Button type="button" variant="ghost" disabled={saving} onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}
