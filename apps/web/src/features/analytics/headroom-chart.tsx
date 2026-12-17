'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Download } from 'lucide-react';
import type { AnalyticsReport } from '@ostia/contracts';
import { ScopeSelect } from '@/components/scope-select';
import { Button } from '@/components/ui/button';
import { capabilityLabel, scopeReasonInfo } from '@/lib/operations-display';
import { collectorFreshness } from './collector-line';
import { analyticsExport, exportFilename } from './export';
import { HeadroomPlot } from './headroom-plot';
import { chartSeries, metricOptions } from './metric-series';

/**
 * The chart part of the analytics section: title, optional metric picker,
 * the plot (or the honest reason it is empty) and its reading note.
 */
export function HeadroomPanel({
  report,
  rangeLabel,
  onWiden,
  onReset,
}: {
  report: AnalyticsReport;
  rangeLabel: string;
  onWiden: () => void;
  onReset: () => void;
}) {
  const [selectedMetric, setMetric] = useState('all');
  const metrics = metricOptions(report);
  const history = chartSeries(report, selectedMetric).map((series) => ({
    ...series,
    label: capabilityLabel(series.scope.capability),
  }));
  const hasPoints = history.some(({ samples }) =>
    samples.some(({ headroomPercent }) => headroomPercent !== null),
  );
  const collector = collectorFreshness(report.collector);
  const download = () => {
    const blob = new Blob([analyticsExport(report, 'json')], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = exportFilename(report, 'json');
    anchor.click();
    URL.revokeObjectURL(url);
  };
  const observed = report.series.filter(({ coverage }) => coverage.samplesInRange > 0).length;
  const metricEmpty = selectedMetric !== 'all' && report.chartReason === null;
  const info = scopeReasonInfo[report.chartReason ?? 'no-verified-allowance'];
  const action =
    report.series.length === 0 ? (
      <Button size="sm" variant="outline" onClick={onReset}>
        Reset filters
      </Button>
    ) : metricEmpty ? (
      <Button size="sm" variant="outline" onClick={() => setMetric('all')}>
        Show all metrics
      </Button>
    ) : report.chartReason === 'no-data-in-range' ? (
      <Button size="sm" variant="outline" onClick={onWiden}>
        Widen to 30 days
      </Button>
    ) : report.chartReason === 'no-credentials' ? (
      <Button size="sm" variant="outline" asChild>
        <Link href="/connections">Open Connections</Link>
      </Button>
    ) : report.chartReason === 'collector-error' || report.chartReason === 'collector-not-run' ? (
      <Button size="sm" variant="outline" asChild>
        <Link href="/system">Open System health</Link>
      </Button>
    ) : (
      <Button size="sm" variant="outline" asChild>
        <Link href="/analytics/quotas">Open Quotas</Link>
      </Button>
    );
  const title =
    report.series.length === 0
      ? 'No scopes match these filters'
      : metricEmpty
        ? 'No points for this metric'
        : info.label;
  const detail =
    report.series.length === 0
      ? 'Clear a filter to include more Provider accounts and services.'
      : metricEmpty
        ? 'The selected metric has no recorded history.'
        : info.detail;
  if (!hasPoints) {
    return (
      <section
        aria-labelledby="headroom-title"
        className="flex flex-wrap items-center justify-between gap-2 p-3"
      >
        <div className="min-w-0">
          <h2 id="headroom-title" className="text-xs font-semibold">
            Quota headroom over time
          </h2>
          <p className="text-muted-foreground text-[11px]">
            <span className="text-foreground font-medium">{title}</span> · {detail} · {rangeLabel}
          </p>
          <p
            className={
              collector.stale
                ? 'text-status-warning text-[11px]'
                : 'text-muted-foreground text-[11px]'
            }
          >
            {collector.label}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {report.series.length > 0 && (
            <Button size="sm" variant="outline" onClick={download}>
              <Download /> Export
            </Button>
          )}
          {action}
        </div>
      </section>
    );
  }
  return (
    <section aria-labelledby="headroom-title" className="min-w-0 space-y-2 p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 id="headroom-title" className="text-sm font-semibold">
            Quota headroom over time
          </h2>
          <p className="text-muted-foreground text-xs">
            {observed} of {report.series.length} scopes with observations · {rangeLabel}
          </p>
          <p
            className={
              collector.stale
                ? 'text-status-warning text-[11px]'
                : 'text-muted-foreground text-[11px]'
            }
          >
            {collector.label}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ScopeSelect
            id="analytics-metric"
            label="Quota metric"
            value={selectedMetric}
            options={[{ value: 'all', label: 'All service scopes' }, ...metrics]}
            onChange={setMetric}
          />
          <Button size="sm" variant="outline" onClick={download}>
            <Download /> Export
          </Button>
        </div>
      </div>
      <HeadroomPlot series={history} />
      <p className="text-muted-foreground text-[11px]">
        Percent of allowance remaining per scope. The dashed line marks 20% headroom.
      </p>
    </section>
  );
}
