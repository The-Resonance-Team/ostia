import type { QuotaObservation } from '@ostia/contracts';
import { report, row, sample, type AnalyticsSeries } from './analytics.fixtures';

const days = ['2026-12-09', '2026-12-11', '2026-12-13', '2026-12-15'] as const;

function history(headroom: number): QuotaObservation[] {
  return days.map((day, index) => sample(`${day}T09:00:00.000Z`, headroom - index * 2));
}

function blockedNotification(): AnalyticsSeries {
  return row({
    provider: 'resend',
    capability: 'notifications',
    used: 100,
    limit: 100,
    headroomPercent: 0,
    status: 'blocked',
    reason: 'allowance-exhausted',
    eligibility: [{ operation: 'notify', eligible: false, reason: 'allowance-exhausted' }],
  });
}

/** No collector run and no samples: the chart's reason block state. */
export function noDataReport() {
  return report(
    [
      row({
        provider: 'cloudflare',
        capability: 'ai',
        status: 'unmeasured',
        reason: 'collector-not-run',
      }),
      row({
        provider: 'cloudflare',
        capability: 'search',
        status: 'unmeasured',
        reason: 'collector-not-run',
      }),
      row({
        provider: 'oracle-cloud',
        capability: 'database',
        status: 'unmeasured',
        reason: 'collector-not-run',
      }),
      row({
        provider: 'vercel',
        capability: 'compute',
        status: 'unmeasured',
        reason: 'collector-not-run',
      }),
      row({
        provider: 'resend',
        capability: 'notifications',
        status: 'blocked',
        reason: 'no-credentials',
        configured: false,
      }),
      row({
        provider: 'github',
        capability: 'storage',
        status: 'unmeasured',
        reason: 'collector-not-run',
      }),
    ],
    { collector: null, chartReason: 'collector-not-run' },
  );
}

/** Four measured scopes out of eight. */
export function partialReport() {
  return report([
    row({
      provider: 'cloudflare',
      capability: 'ai',
      used: 176,
      limit: 1000,
      headroomPercent: 82.4,
      samples: history(84),
    }),
    row({
      provider: 'cloudflare',
      capability: 'search',
      used: 550,
      limit: 1000,
      headroomPercent: 45,
      samples: history(48),
    }),
    row({
      provider: 'oracle-cloud',
      capability: 'database',
      used: 880,
      limit: 1000,
      headroomPercent: 12,
      samples: history(15),
      eligibility: [
        { operation: 'act', eligible: false, reason: 'allowance-exhausted' },
        { operation: 'create', eligible: true, reason: 'ready' },
        { operation: 'destroy', eligible: true, reason: 'ready' },
      ],
    }),
    row({
      provider: 'vercel',
      capability: 'compute',
      status: 'unmeasured',
      reason: 'no-verified-allowance',
    }),
    blockedNotification(),
    row({
      provider: 'github',
      capability: 'storage',
      status: 'unmeasured',
      reason: 'no-data-in-range',
      lastMeasuredAt: '2026-11-20T09:00:00.000Z',
    }),
    row({
      provider: 'supabase',
      capability: 'database',
      status: 'blocked',
      reason: 'no-credentials',
      configured: false,
    }),
    row({
      provider: 'upstash',
      capability: 'cache',
      used: 90,
      limit: 1000,
      headroomPercent: 91,
      samples: history(92),
    }),
  ]);
}

/** Every scope measured, grouped by service. */
export function fullReport() {
  return report([
    row({
      provider: 'cloudflare',
      capability: 'ai',
      used: 176,
      limit: 1000,
      headroomPercent: 82.4,
      samples: history(84),
    }),
    row({
      provider: 'oracle-cloud',
      capability: 'ai',
      used: 300,
      limit: 1000,
      headroomPercent: 70,
      samples: history(72),
    }),
    row({
      provider: 'cloudflare',
      capability: 'search',
      used: 550,
      limit: 1000,
      headroomPercent: 45,
      samples: history(48),
    }),
    row({
      provider: 'context7',
      capability: 'search',
      used: 120,
      limit: 1000,
      headroomPercent: 88,
      samples: history(90),
    }),
    row({
      provider: 'oracle-cloud',
      capability: 'database',
      used: 880,
      limit: 1000,
      headroomPercent: 12,
      samples: history(15),
    }),
    row({
      provider: 'neon',
      capability: 'database',
      used: 40,
      limit: 500,
      headroomPercent: 92,
      samples: history(93),
    }),
    row({
      provider: 'vercel',
      capability: 'compute',
      used: 20,
      limit: 100,
      headroomPercent: 80,
      samples: history(82),
    }),
    blockedNotification(),
  ]);
}

/** Many providers for the Group by = Provider view. */
export function manyProvidersReport() {
  return report([
    row({
      provider: 'cloudflare',
      capability: 'ai',
      used: 176,
      limit: 1000,
      headroomPercent: 82.4,
      samples: history(84),
    }),
    row({
      provider: 'cloudflare',
      capability: 'search',
      used: 550,
      limit: 1000,
      headroomPercent: 45,
      samples: history(48),
    }),
    row({
      provider: 'oracle-cloud',
      capability: 'database',
      used: 880,
      limit: 1000,
      headroomPercent: 12,
      samples: history(15),
    }),
    row({
      provider: 'oracle-cloud',
      capability: 'compute',
      used: 2,
      limit: 4,
      headroomPercent: 50,
      samples: history(52),
    }),
    row({
      provider: 'vercel',
      capability: 'compute',
      used: 20,
      limit: 100,
      headroomPercent: 80,
      samples: history(82),
    }),
    blockedNotification(),
    row({
      provider: 'github',
      capability: 'storage',
      status: 'unmeasured',
      reason: 'no-data-in-range',
      lastMeasuredAt: '2026-11-20T09:00:00.000Z',
    }),
    row({
      provider: 'neon',
      capability: 'database',
      used: 40,
      limit: 500,
      headroomPercent: 92,
      samples: history(93),
    }),
  ]);
}
