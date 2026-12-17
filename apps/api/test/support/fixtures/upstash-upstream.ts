import type { UpstashFetch } from '../../../src/modules/upstash/connection/http';

/**
 * Replayable Upstash upstream answers.
 *
 * The Developer API is Basic-authenticated; the Redis data plane is Bearer.
 * `partial` keeps Redis available and denies Vector, and the failure
 * scenarios answer every management request the same way.
 */
export type UpstashUpstreamScenario =
  'ok' | 'unauthorized' | 'forbidden' | 'partial' | 'rate-limit' | 'timeout';

export const UPSTASH_FIXTURE = {
  email: 'operator@example.test',
  apiKey: 'api-key-fixture',
  endpoint: 'us1-merry-cat-32748.upstash.io',
  token: 'rest-token-fixture',
  databases: [{ database_id: 'db-1', database_name: 'cache', type: 'free', region: 'us-east-1' }],
  bandwidthBytes: 2 * 1000 ** 3,
} as const;

export function upstashUpstream(scenario: UpstashUpstreamScenario): UpstashFetch {
  return async (input, init) => {
    const url = new URL(input);
    if (url.hostname !== 'api.upstash.com') {
      // The data plane: prove the Bearer token is the separate one.
      const authorization = new Headers(init?.headers).get('authorization');
      if (authorization !== `Bearer ${UPSTASH_FIXTURE.token}`)
        return new Response(JSON.stringify({ error: 'bad token' }), { status: 401 });
      return new Response(JSON.stringify({ result: 'value' }));
    }
    if (scenario === 'timeout') {
      const signal = init?.signal;
      return await new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason));
      });
    }
    const refuse = (status: number) =>
      new Response(JSON.stringify({ error: `fixture ${status}` }), { status });
    if (scenario === 'unauthorized') return refuse(401);
    if (scenario === 'forbidden') return refuse(403);
    if (scenario === 'rate-limit') return refuse(429);
    if (scenario === 'partial' && url.pathname === '/v2/vector/index') return refuse(403);
    if (url.pathname === '/v2/redis/databases')
      return new Response(JSON.stringify(UPSTASH_FIXTURE.databases));
    if (url.pathname === '/v2/redis/stats/db-1')
      return new Response(
        JSON.stringify({ total_monthly_bandwidth: UPSTASH_FIXTURE.bandwidthBytes }),
      );
    if (url.pathname === '/v2/qstash/users') return new Response(JSON.stringify([]));
    if (url.pathname === '/v2/vector/index') return new Response(JSON.stringify([]));
    return new Response(JSON.stringify({}), { status: 404 });
  };
}
