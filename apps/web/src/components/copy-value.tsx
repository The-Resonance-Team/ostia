'use client';

import { useState } from 'react';
import { Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';

export function CopyValue({ label, value }: { label: string; value: string }) {
  const [status, setStatus] = useState('');
  return (
    <span className="inline-flex items-center gap-1">
      <Button
        size="icon"
        type="button"
        variant="ghost"
        aria-label={`Copy ${label}`}
        onClick={async () => {
          setStatus('');
          try {
            await navigator.clipboard.writeText(value);
            setStatus('Copied');
          } catch {
            setStatus('Copy failed');
          }
        }}
      >
        <Copy />
      </Button>
      <span role="status" className="text-muted-foreground text-xs">
        {status}
      </span>
    </span>
  );
}
