import type { VercelFetch } from '../../../src/modules/vercel/http';

/** The Vercel scenarios the integration suite replays. */
export type VercelUpstreamScenario =
  | 'ok'
  | 'partial'
  | 'unauthorized'
  | 'forbidden'
  | 'rate-limit'
  | 'timeout'
  | 'upstream'
  | 'repeated';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function deployment(uid: string, name: string) {
  return {
    uid,
    name,
    url: `${name}-9jaeg38me.vercel.app`,
    readyState: 'READY',
    projectId: `prj_${name}`,
    target: 'production',
    created: 1_700_000_000_000,
  };
}

/**
 * A stand-in for the Vercel deployment list.
 *
 * Two pages in the healthy case; `partial` fails the second page after the
 * first was read; `repeated` never advances `pagination.next`, which the
 * adapter's repeat guard must stop.
 */
export function vercelUpstream(scenario: VercelUpstreamScenario = 'ok') {
  const calls: string[] = [];
  const fetch: VercelFetch = async (input) => {
    const url = new URL(input);
    calls.push(url.toString());
    if (scenario === 'unauthorized')
      return json({ error: { code: 'unauthorized', message: 'Invalid token' } }, 401);
    if (scenario === 'forbidden')
      return json({ error: { code: 'forbidden', message: 'Not authorized' } }, 403);
    if (scenario === 'rate-limit')
      return json({ error: { code: 'rate_limited', message: 'Slow down' } }, 429);
    if (scenario === 'upstream')
      return json({ error: { code: 'internal', message: 'Bad gateway' } }, 502);
    if (scenario === 'timeout') throw new DOMException('timeout', 'TimeoutError');
    const until = url.searchParams.get('until');
    if (until === null)
      return json({
        deployments: [deployment('dpl_first', 'web'), deployment('dpl_second', 'docs')],
        pagination: { count: 2, next: 1_540_095_775_951, prev: null },
      });
    if (scenario === 'partial') return json({ error: { message: 'Second page failed' } }, 500);
    if (scenario === 'repeated')
      return json({
        deployments: [deployment('dpl_third', 'api')],
        pagination: { count: 1, next: 1_540_095_775_951, prev: null },
      });
    return json({
      deployments: [deployment('dpl_third', 'api')],
      pagination: { count: 1, next: null, prev: 1_540_095_775_951 },
    });
  };
  return { calls, fetch };
}
