'use client';

import { useId } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { AnalyticsReport } from '@ostia/contracts';
import { providerLabel } from '@/lib/operations-display';

export type ChartSeries = {
  scope: AnalyticsReport['series'][number]['scope'];
  samples: readonly { observedAt: string; headroomPercent: number | null }[];
  label: string;
};

/** The dashboard's chart palette, from the theme. */
const CHART_COLORS = [
  'var(--chart-1)',
  'var(--chart-2)',
  'var(--chart-3)',
  'var(--chart-4)',
  'var(--chart-5)',
] as const;

function seriesColor(index: number) {
  return CHART_COLORS[index % CHART_COLORS.length];
}

type TooltipEntry = {
  name?: string;
  value?: number | null;
  color?: string;
  dataKey?: string | number;
};

type LegendEntry = { value?: string; color?: string };

export function HeadroomPlot({ series }: { series: ChartSeries[] }) {
  const rawId = useId();
  const id = rawId.replaceAll(':', '');
  const points = new Map<number, Record<string, number | null>>();
  const names = series.map(
    ({ scope, label }) => `${providerLabel(scope.provider)} · ${scope.account} · ${label}`,
  );
  series.forEach(({ samples }, index) => {
    for (const { observedAt, headroomPercent } of samples) {
      const hour = Math.floor(Date.parse(observedAt) / 3_600_000) * 3_600_000;
      const point = points.get(hour) ?? { time: hour };
      point[`s${index}`] = headroomPercent;
      points.set(hour, point);
    }
  });
  const samples = [...points].toSorted(([a], [b]) => a - b).map(([, sample]) => sample);
  const first = samples[0]?.time;
  const last = samples.at(-1)?.time;
  const shortSpan =
    typeof first === 'number' && typeof last === 'number' && last - first <= 36 * 3_600_000;
  const formatTick = (time: number) =>
    shortSpan
      ? new Date(time).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
      : new Date(time).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return (
    <div
      id={id}
      className="h-64 min-w-0"
      role="img"
      aria-label="Percent of quota remaining across selected scopes"
    >
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={samples} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <defs>
            {names.map((name, index) => (
              <linearGradient key={name} id={`${id}-fill-${index}`} x1="0" y1="0" x2="0" y2="1">
                <stop
                  offset="0%"
                  stopColor={seriesColor(index)}
                  stopOpacity={series.length === 1 ? 0.32 : 0.14}
                />
                <stop offset="100%" stopColor={seriesColor(index)} stopOpacity={0.02} />
              </linearGradient>
            ))}
          </defs>
          <CartesianGrid
            vertical={false}
            stroke="var(--border)"
            strokeDasharray="3 4"
            strokeOpacity={0.8}
          />
          <XAxis
            dataKey="time"
            type="number"
            domain={[(min: number) => min - 3_600_000, (max: number) => max + 3_600_000]}
            tickLine={false}
            axisLine={false}
            tickMargin={8}
            minTickGap={32}
            tick={{ fill: 'var(--muted-foreground)', fontSize: 11 }}
            tickFormatter={formatTick}
          />
          <YAxis
            domain={[0, 100]}
            ticks={[0, 25, 50, 75, 100]}
            tickLine={false}
            axisLine={false}
            width={48}
            tick={{ fill: 'var(--muted-foreground)', fontSize: 11 }}
            tickFormatter={(value: number) => `${value}%`}
          />
          <ReferenceLine
            y={20}
            stroke="var(--status-warning)"
            strokeDasharray="4 4"
            strokeOpacity={0.7}
          />
          <Tooltip
            content={<HeadroomTooltip />}
            cursor={{ stroke: 'var(--border)', strokeDasharray: '3 3' }}
          />
          <Legend content={<HeadroomLegend />} />
          {names.map((name, index) => (
            <Area
              key={name}
              name={name}
              dataKey={`s${index}`}
              type="monotone"
              stroke={seriesColor(index)}
              strokeWidth={2}
              fill={`url(#${id}-fill-${index})`}
              connectNulls={false}
              dot={samples.length < 8 ? { r: 2.5, strokeWidth: 0 } : false}
              activeDot={{ r: 4, strokeWidth: 2, stroke: 'var(--card)' }}
            />
          ))}
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

function HeadroomTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: TooltipEntry[];
  label?: number;
}) {
  if (!active || !payload?.length) return null;
  const rows = payload.filter((entry) => entry.value !== null && entry.value !== undefined);
  return (
    <div className="bg-popover text-popover-foreground rounded-lg border px-3 py-2 text-xs shadow-md">
      <p className="text-muted-foreground mb-1.5 font-medium">
        {new Date(Number(label)).toLocaleString()}
      </p>
      {rows.length === 0 ? (
        <p className="text-muted-foreground">No measurement at this time.</p>
      ) : (
        <ul className="space-y-1">
          {rows.map((entry) => (
            <li key={String(entry.dataKey)} className="flex items-center gap-2">
              <span
                aria-hidden
                className="size-2 shrink-0 rounded-full"
                style={{ background: entry.color }}
              />
              <span className="max-w-64 truncate">{entry.name}</span>
              <span className="ms-auto pl-3 font-medium tabular-nums">
                {Math.round(entry.value ?? 0)}%
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function HeadroomLegend({ payload }: { payload?: LegendEntry[] }) {
  if (!payload?.length) return null;
  const shown = payload.slice(0, 6);
  return (
    <ul className="mt-2 flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5">
      {shown.map((entry) => (
        <li
          key={entry.value}
          className="text-muted-foreground flex items-center gap-1.5 text-[11px]"
        >
          <span
            aria-hidden
            className="size-2 shrink-0 rounded-full"
            style={{ background: entry.color }}
          />
          <span className="max-w-56 truncate">{entry.value}</span>
        </li>
      ))}
      {payload.length > shown.length && (
        <li className="text-muted-foreground text-[11px]">+{payload.length - shown.length} more</li>
      )}
    </ul>
  );
}
