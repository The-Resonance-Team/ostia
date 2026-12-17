import { AZURE_FIXTURE } from '@ostia/contracts';
import type { AzureFetch } from '../../../src/modules/azure/http';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const app = {
  id: `/subscriptions/${AZURE_FIXTURE.subscriptionId}/resourceGroups/apps/providers/Microsoft.Web/sites/api`,
  name: 'api',
  type: 'Microsoft.Web/sites',
  location: 'southeastasia',
  provisioningState: 'Succeeded',
  tags: { secret: 'do-not-expose' },
  sku: { name: 'B1', tier: 'Basic' },
};

const account = {
  id: `/subscriptions/${AZURE_FIXTURE.subscriptionId}/resourceGroups/apps/providers/Microsoft.CognitiveServices/accounts/models`,
  name: 'models',
  type: 'Microsoft.CognitiveServices/accounts',
  location: 'eastus',
  provisioningState: 'Succeeded',
  sku: { name: 'S0' },
};

const vm = {
  id: `/subscriptions/${AZURE_FIXTURE.subscriptionId}/resourceGroups/apps/providers/Microsoft.Compute/virtualMachines/web`,
  name: 'web',
  type: 'Microsoft.Compute/virtualMachines',
  location: 'southeastasia',
};

/** The Azure scenarios the integration suite replays. */
export type AzureUpstreamScenario =
  | 'ok'
  | 'partial'
  | 'unauthorized'
  | 'forbidden'
  | 'rate-limit'
  | 'timeout'
  | 'upstream'
  | 'malformed'
  | 'repeated'
  | 'foreign-next';

/**
 * A stand-in for the tenant token endpoint and the ARM resource list.
 *
 * The healthy list spans two pages. `partial` denies only the second page, so
 * the first page is kept. `foreign-next` points the continuation at another
 * host, which the nextLink guard must refuse. `repeated` points it at the same
 * page, which the repeat guard must stop.
 */
export function azureUpstream(scenario: AzureUpstreamScenario = 'ok') {
  const requests: string[] = [];
  const fetch: AzureFetch = async (input) => {
    requests.push(String(input));
    const url = new URL(String(input));
    if (url.hostname === 'login.microsoftonline.com') {
      if (scenario === 'unauthorized')
        return json({ error: 'invalid_client', error_description: 'must not surface' }, 400);
      if (scenario === 'timeout')
        throw Object.assign(new Error('timed out'), { name: 'TimeoutError' });
      return json({ access_token: 'fixture-token' });
    }
    if (scenario === 'unauthorized')
      return json({ error: { code: 'AuthenticationFailed', message: 'bad token' } }, 401);
    if (scenario === 'forbidden')
      return json({ error: { code: 'AuthorizationFailed', message: 'denied' } }, 403);
    if (scenario === 'rate-limit') return json({ error: { code: 'TooManyRequests' } }, 429);
    if (scenario === 'upstream') return json({ error: { code: 'Internal' } }, 502);
    if (scenario === 'malformed') return new Response('not json', { status: 200 });
    if (scenario === 'timeout')
      throw Object.assign(new Error('timed out'), { name: 'TimeoutError' });
    if (scenario === 'foreign-next')
      return json({ value: [app], nextLink: 'https://attacker.example/subscriptions/x/resources' });
    if (scenario === 'repeated') return json({ value: [app], nextLink: url.href });
    const cursor = url.searchParams.get('$skiptoken') ?? undefined;
    if (cursor === 'page-2' && scenario === 'partial')
      return json({ error: { code: 'AuthorizationFailed', message: 'denied' } }, 403);
    if (cursor === undefined) {
      const next = new URL(url.href);
      next.searchParams.set('$skiptoken', 'page-2');
      return json({ value: [app, account], nextLink: next.href });
    }
    return json({ value: [vm] });
  };
  return { requests, fetch };
}
