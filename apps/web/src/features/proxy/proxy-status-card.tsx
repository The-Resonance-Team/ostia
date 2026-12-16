import { ArrowDownToLine, ArrowUpFromLine, Database, Timer } from 'lucide-react';
import { StatusPill } from '@/components/status-pill';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';
import type { ProxyStatus } from './proxy-status';

export function ProxyStatusCard({ status }: { status: ProxyStatus | null }) {
  if (status === null) {
    return (
      <Card id="mysql-proxy" className="scroll-mt-20">
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <div className="space-y-1">
            <CardTitle className="flex items-center gap-2 text-sm font-medium">
              <Database className="text-muted-foreground h-4 w-4" />
              MySQL proxy
            </CardTitle>
            <CardDescription>The data-plane TCP proxy that fronts MySQL.</CardDescription>
          </div>
          <StatusPill tone="danger">Offline</StatusPill>
        </CardHeader>
        <CardContent>
          <p className="text-muted-foreground text-sm">
            The API could not retrieve proxy metrics. Check the proxy process and its status URL in
            Settings.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card id="mysql-proxy" className="scroll-mt-20">
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <div className="space-y-1">
          <CardTitle className="flex items-center gap-2 text-sm font-medium">
            <Database className="text-muted-foreground h-4 w-4" />
            MySQL proxy
          </CardTitle>
          <CardDescription>
            Forwarding to <code className="text-xs">{status.target ?? 'unknown target'}</code>
          </CardDescription>
        </div>
        <StatusPill tone={status.lastError ? 'warning' : 'good'}>
          {status.lastError ? 'Degraded' : 'Online'}
        </StatusPill>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Stat label="Active connections" value={status.activeConnections.toLocaleString()} />
          <Stat label="Total connections" value={status.totalConnections.toLocaleString()} />
          <Stat
            label="Client → MySQL"
            value={formatBytes(status.bytesFromClient)}
            icon={<ArrowUpFromLine className="text-muted-foreground h-3.5 w-3.5" />}
          />
          <Stat
            label="MySQL → client"
            value={formatBytes(status.bytesToClient)}
            icon={<ArrowDownToLine className="text-muted-foreground h-3.5 w-3.5" />}
          />
        </div>
        <Separator />
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-muted-foreground flex items-center gap-1.5">
            <Timer className="h-3.5 w-3.5" />
            Up {formatUptime(status.uptimeSeconds)}
          </span>
          <span className="text-muted-foreground">
            Last error:{' '}
            {status.lastError ? (
              <span className="text-destructive">{status.lastError}</span>
            ) : (
              'none'
            )}
          </span>
        </div>
      </CardContent>
    </Card>
  );
}

function Stat({ label, value, icon }: { label: string; value: string; icon?: React.ReactNode }) {
  return (
    <div>
      <p className="text-muted-foreground flex items-center gap-1 text-xs">
        {icon}
        {label}
      </p>
      <p className="text-xl font-semibold tabular-nums">{value}</p>
    </div>
  );
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KiB', 'MiB', 'GiB', 'TiB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(1)} ${units[unit]}`;
}

function formatUptime(seconds: number): string {
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3_600);
  const minutes = Math.floor((seconds % 3_600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m`;
  return `${seconds}s`;
}
