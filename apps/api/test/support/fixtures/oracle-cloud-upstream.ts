import type { OracleCloudFetch } from '../../../src/modules/oracle-cloud/connection/http';

/**
 * Replayable OCI upstream answers.
 *
 * `ok` returns seeded resources, `partial` denies one service while the
 * others answer, and the failure scenarios answer every request the same way
 * so a test can prove the classification: 401/403 are rejections, 429 and a
 * timeout are ambiguous.
 */
export type OracleUpstreamScenario =
  'ok' | 'unauthorized' | 'forbidden' | 'partial' | 'rate-limit' | 'timeout';

export const ORACLE_FIXTURE = {
  tenancy: 'ocid1.tenancy.oc1..fixture',
  user: 'ocid1.user.oc1..fixture',
  fingerprint: `${'aa:'.repeat(15)}aa`,
  region: 'ap-singapore-1',
  namespace: 'fixture-namespace',
  instance: { id: 'ocid1.instance.oc1..fixture', displayName: 'control-api' },
  volume: { id: 'ocid1.volume.oc1..fixture', displayName: 'control-data' },
  bucket: { name: 'control-assets', namespace: 'fixture-namespace' },
} as const;

const refused = (status: number, code: string) =>
  new Response(JSON.stringify({ code, message: `Fixture ${code}` }), { status });

export function oracleUpstream(scenario: OracleUpstreamScenario): OracleCloudFetch {
  return async (input, init) => {
    const path = new URL(input).pathname;
    if (scenario === 'timeout') {
      const signal = init?.signal;
      return await new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason));
      });
    }
    if (scenario === 'unauthorized') return refused(401, 'NotAuthenticated');
    if (scenario === 'forbidden') return refused(403, 'NotAuthorizedOrNotFound');
    if (scenario === 'rate-limit') return refused(429, 'TooManyRequests');
    if (scenario === 'partial' && path === '/20160918/volumes')
      return refused(403, 'NotAuthorizedOrNotFound');
    if (path === '/n') return new Response(JSON.stringify(ORACLE_FIXTURE.namespace));
    if (path === '/20160918/instances')
      return new Response(JSON.stringify([ORACLE_FIXTURE.instance]));
    if (path === '/20160918/volumes') return new Response(JSON.stringify([ORACLE_FIXTURE.volume]));
    if (path.endsWith('/b')) return new Response(JSON.stringify([ORACLE_FIXTURE.bucket]));
    return new Response(JSON.stringify([]));
  };
}
