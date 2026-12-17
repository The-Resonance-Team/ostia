import { generateKeyPairSync } from 'node:crypto';
import { GOOGLE_CLOUD_FIXTURE } from '@ostia/contracts';
import type { GoogleCloudFetch } from '../../../src/modules/google-cloud/http';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** A throwaway RSA service account key; no secret, generated per test run. */
export function googleCloudServiceAccountKey(): string {
  const { privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  return JSON.stringify({
    client_email: GOOGLE_CLOUD_FIXTURE.clientEmail,
    private_key: privateKey,
  });
}

/** The Google Cloud scenarios the integration suite replays. */
export type GoogleCloudUpstreamScenario =
  | 'ok'
  | 'partial'
  | 'unauthorized'
  | 'forbidden'
  | 'rate-limit'
  | 'timeout'
  | 'upstream'
  | 'malformed'
  | 'repeated';

/**
 * A stand-in for the OAuth token exchange and Cloud Asset Inventory.
 *
 * Every service answers one asset of its first requested type; storage spans a
 * second page in the healthy scenario. `partial` denies the second page of
 * compute only, so its first page is kept while the other services stay whole.
 */
export function googleCloudUpstream(scenario: GoogleCloudUpstreamScenario = 'ok') {
  const requests: string[] = [];
  const fetch: GoogleCloudFetch = async (input) => {
    requests.push(String(input));
    if (String(input).startsWith('https://oauth2.googleapis.com')) {
      if (scenario === 'timeout')
        throw Object.assign(new Error('timed out'), { name: 'TimeoutError' });
      return json({ access_token: 'fixture-token' });
    }
    if (scenario === 'unauthorized') return json({ error: { message: 'invalid token' } }, 401);
    if (scenario === 'forbidden') return json({ error: { message: 'denied' } }, 403);
    if (scenario === 'rate-limit') return json({ error: { message: 'quota' } }, 429);
    if (scenario === 'upstream') return json({ error: { message: 'bad gateway' } }, 502);
    if (scenario === 'malformed') return new Response('not json', { status: 200 });
    const url = new URL(String(input));
    const type = url.searchParams.getAll('assetTypes')[0] ?? 'compute.googleapis.com/Instance';
    const cursor = url.searchParams.get('pageToken') ?? undefined;
    const service = type.split('.')[0];
    if (scenario === 'partial' && service === 'compute' && cursor === 'page-2')
      return json({ error: { message: 'denied' } }, 403);
    if (scenario === 'repeated' && service === 'storage')
      return json({ assets: [asset(type, 'storage')], nextPageToken: 'same' });
    if (service === 'storage' && cursor === undefined)
      return json({ assets: [asset(type, 'storage')], nextPageToken: 'storage-2' });
    if (service === 'compute' && cursor === undefined && scenario !== 'partial')
      return json({ assets: [asset(type, 'compute')] });
    if (service === 'compute' && cursor === undefined)
      return json({ assets: [asset(type, 'compute')], nextPageToken: 'page-2' });
    return json({ assets: [asset(type, 'second')] });
  };
  return { requests, fetch };
}

function asset(type: string, suffix: string) {
  return {
    name: `//${type.split('/')[0]}/projects/${GOOGLE_CLOUD_FIXTURE.projectId}/items/${type.split('/').at(-1)}-${suffix}`,
    assetType: type,
    updateTime: '2026-01-01T00:00:00Z',
    resource: {
      location: 'us-central1',
      version: 'v1',
      data: {
        displayName: `${type.split('/').at(-1)}-${suffix}`,
        storageClass: 'STANDARD',
        status: 'RUNNING',
        apiKey: 'do-not-expose',
      },
    },
  };
}
