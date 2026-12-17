import type { ScopeReason, ScopeStatus } from '@ostia/contracts';
import type { Capability, QuotaReport, RoutingDecision } from '@/lib/control-api';

/** The status color vocabulary shared by every Control badge. */
export type StatusTone = 'good' | 'warning' | 'danger' | 'neutral' | 'primary';

const providerNames: Record<string, string> = {
  'oracle-cloud': 'Oracle Cloud',
  vercel: 'Vercel',
  context7: 'Context7',
  aws: 'AWS',
  'google-cloud': 'Google Cloud',
  github: 'GitHub',
  'grafana-cloud': 'Grafana Cloud',
  'mongodb-atlas': 'MongoDB Atlas',
};

export function providerLabel(name: string) {
  return providerNames[name] ?? name.charAt(0).toUpperCase() + name.slice(1);
}

export function capabilityLabel(name: Capability) {
  return name === 'ai' ? 'AI' : name.charAt(0).toUpperCase() + name.slice(1);
}

export type QuotaState = 'available' | 'low' | 'exhausted' | 'unknown' | 'missing';

export const quotaLabels: Record<QuotaState, string> = {
  available: 'Available',
  low: 'Low',
  exhausted: 'Exhausted',
  unknown: 'Unknown',
  missing: 'No report',
};

export const LOW_HEADROOM_THRESHOLD = 20;

export function quotaState(report?: QuotaReport): QuotaState {
  if (!report) return 'missing';
  if (report.unknown || report.headroomPercent === null) return 'unknown';
  if (report.headroomPercent <= 0) return 'exhausted';
  return report.headroomPercent < LOW_HEADROOM_THRESHOLD ? 'low' : 'available';
}

export function percentLabel(value: number) {
  if (value > 0 && value < 1) return '<1%';
  return `${Math.round(value)}%`;
}

export const decisionReasons: Record<RoutingDecision['reason'], string> = {
  pinned: 'Pinned',
  'highest-headroom': 'Highest headroom',
  fallback: 'Fallback',
};

export function shortIdentifier(value: string) {
  return value.length > 19 ? `${value.slice(0, 8)}…${value.slice(-6)}` : value;
}

export function resourceLabel(resource: { name?: string; id: string }) {
  const opaque =
    /^(ocid1\.|dpl_|c[a-z0-9]{23,31}$|[a-f0-9]{32}$|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$)/i;
  return resource.name && !opaque.test(resource.name)
    ? resource.name
    : shortIdentifier(resource.id);
}

export function providerMessage(value: string) {
  return value.replace(/\[REDACTED\]/gi, 'credential');
}

/**
 * The one vocabulary for why a scope is ready, blocked or unmeasured.
 * Overview and Analytics both render these labels and tones.
 */
export const scopeReasonInfo: Record<
  ScopeReason,
  { label: string; tone: StatusTone; detail: string }
> = {
  ready: { label: 'Ready', tone: 'good', detail: 'At least one operation can route.' },
  'low-allowance': {
    label: 'Low allowance',
    tone: 'warning',
    detail: 'Headroom is under 20%.',
  },
  'no-credentials': {
    label: 'Missing credentials',
    tone: 'danger',
    detail: 'Configure the account before routing.',
  },
  'collector-not-run': {
    label: 'Collector not run',
    tone: 'neutral',
    detail: 'No quota sample has been recorded yet.',
  },
  'collector-error': {
    label: 'Collector error',
    tone: 'danger',
    detail: 'The last quota sample failed.',
  },
  'no-verified-allowance': {
    label: 'Allowance unknown',
    tone: 'warning',
    detail: 'No verified provider measurement.',
  },
  'stale-allowance': {
    label: 'Measurement stale',
    tone: 'warning',
    detail: 'The last Provider measurement expired or its window ended.',
  },
  'allowance-exhausted': {
    label: 'Allowance exhausted',
    tone: 'danger',
    detail: 'A required quota metric has no remaining allowance.',
  },
  'outside-pin': {
    label: 'Pinned elsewhere',
    tone: 'neutral',
    detail: 'The routing pin excludes this provider.',
  },
  'operation-unsupported': {
    label: 'Unsupported',
    tone: 'neutral',
    detail: 'No adapter serves this operation.',
  },
  'free-allowance-guard': {
    label: 'Allowance guard',
    tone: 'danger',
    detail: 'Every account for the service is exhausted.',
  },
  'no-data-in-range': {
    label: 'No data in range',
    tone: 'neutral',
    detail: 'Observations exist outside the selected range.',
  },
};

/** Ready / Blocked / Unmeasured, the summary and table's status badges. */
export const scopeStatusInfo: Record<ScopeStatus, { label: string; tone: StatusTone }> = {
  ready: { label: 'Ready', tone: 'good' },
  blocked: { label: 'Blocked', tone: 'danger' },
  unmeasured: { label: 'Unmeasured', tone: 'warning' },
};
