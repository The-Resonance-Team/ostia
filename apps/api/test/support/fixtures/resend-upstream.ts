/**
 * A deterministic stand-in for the Resend endpoints the provider module
 * calls: `POST /emails`, `GET /domains` and `GET /usage`.
 *
 * Keys and addresses are fixtures; no real credential or recipient appears.
 */
export const RESEND_FIXTURE = {
  key: 're-fixture-key',
  from: 'Control <control@example.test>',
  to: 'ops@example.test',
  subject: 'Fixture alert',
  dailyLimit: 100,
  dailyUsed: 98,
  monthlyLimit: 3_000,
  monthlyUsed: 2_980,
} as const;

export type ResendUpstreamScenario =
  'ok' | 'forbidden' | 'rate-limit' | 'timeout' | 'upstream' | 'no-id' | 'usage-unverified';

export function resendUpstream(scenario: ResendUpstreamScenario = 'ok') {
  const requests: { url: string; init?: RequestInit }[] = [];
  const fetch = async (url: string, init?: RequestInit): Promise<Response> => {
    requests.push({ url, init });
    if (scenario === 'timeout') {
      const error = new Error('the request timed out');
      error.name = 'TimeoutError';
      throw error;
    }
    if (scenario === 'rate-limit')
      return Response.json({ message: 'Too many requests' }, { status: 429 });
    if (scenario === 'forbidden')
      return Response.json({ message: 'Recipient not in the allowlist' }, { status: 403 });
    if (scenario === 'upstream') return new Response('bad gateway', { status: 502 });
    if (url.endsWith('/usage'))
      return Response.json({
        emails: {
          daily: {
            used: RESEND_FIXTURE.dailyUsed,
            limit: scenario === 'usage-unverified' ? 500 : RESEND_FIXTURE.dailyLimit,
            resets_at: '2026-12-16T00:00:00.000Z',
          },
          monthly: {
            used: RESEND_FIXTURE.monthlyUsed,
            limit: RESEND_FIXTURE.monthlyLimit,
            resets_at: '2027-01-01T00:00:00.000Z',
          },
        },
      });
    if (url.endsWith('/domains'))
      return Response.json({
        data: [
          {
            id: 'domain-fixture',
            name: 'example.test',
            status: 'verified',
            region: 'us-east-1',
            capabilities: { sending: 'enabled', receiving: 'disabled' },
          },
        ],
      });
    if (scenario === 'no-id') return Response.json({ accepted: true });
    return Response.json({ id: 'email-fixture-1' });
  };
  return { requests, fetch };
}
