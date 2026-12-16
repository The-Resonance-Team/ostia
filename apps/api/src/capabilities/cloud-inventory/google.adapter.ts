import { sign } from 'node:crypto';
import type { AccountName } from '../../credentials/credentials';
import type {
  CapabilityAdapter,
  InventoryReport,
  InventoryResource,
} from '../../providers/capability-adapter';
import { isRecord } from '../../record';
import { requireCredentials } from '../credentials';
import { jsonResult, type FetchLike } from '../http';
import { inventoryMetadata } from '../inventory-metadata';
import type { CloudInventoryOptions } from './types';

const scopeTypes = {
  compute: [
    'compute.googleapis.com/Instance',
    'run.googleapis.com/Service',
    'run.googleapis.com/Job',
    'cloudfunctions.googleapis.com/Function',
  ],
  storage: ['storage.googleapis.com/Bucket', 'compute.googleapis.com/Disk'],
  database: [
    'sqladmin.googleapis.com/Instance',
    'firestore.googleapis.com/Database',
    'spanner.googleapis.com/Instance',
  ],
  queue: [
    'pubsub.googleapis.com/Topic',
    'pubsub.googleapis.com/Subscription',
    'cloudtasks.googleapis.com/Queue',
  ],
  ai: [
    'aiplatform.googleapis.com/Endpoint',
    'aiplatform.googleapis.com/Model',
    'aiplatform.googleapis.com/Index',
  ],
  monitoring: [
    'monitoring.googleapis.com/AlertPolicy',
    'monitoring.googleapis.com/Dashboard',
    'monitoring.googleapis.com/UptimeCheckConfig',
    'logging.googleapis.com/LogBucket',
  ],
} as const;

export type GoogleInventoryScope = keyof typeof scopeTypes;
type Asset = {
  name: string;
  assetType: string;
  updateTime?: string;
  resource?: { location?: string; version?: string; data?: Record<string, unknown> };
};
type AssetPage = { assets?: Asset[]; nextPageToken?: string };

const tokenUrl = 'https://oauth2.googleapis.com/token';

async function serviceToken(raw: string, request: FetchLike) {
  let key: unknown;
  try {
    key = JSON.parse(raw);
  } catch {
    /* Invalid credential format is reported below. */
  }
  if (!isRecord(key) || typeof key.client_email !== 'string' || typeof key.private_key !== 'string')
    throw new Error(
      'Google Cloud service account credential must contain client_email and private_key',
    );
  const now = Math.floor(Date.now() / 1000);
  const encoded = (input: object) => Buffer.from(JSON.stringify(input)).toString('base64url');
  const header = encoded({ alg: 'RS256', typ: 'JWT' });
  const claims = encoded({
    iss: key.client_email,
    aud: tokenUrl,
    iat: now,
    exp: now + 3600,
    scope: 'https://www.googleapis.com/auth/cloud-platform',
  });
  const payload = `${header}.${claims}`;
  let signature: string;
  try {
    signature = sign('RSA-SHA256', Buffer.from(payload), key.private_key).toString('base64url');
  } catch {
    throw new Error('The Google Cloud service account private key is invalid');
  }
  const response = await request(tokenUrl, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${payload}.${signature}`,
    }),
  });
  if (!response.ok)
    throw new Error(`Google service account authentication failed (${response.status})`);
  const { access_token: token } = await jsonResult<{ access_token?: string }>(
    response,
    'Google authorization',
  );
  if (!token) throw new Error('Google did not return an access token');
  return token;
}

function value(data: Record<string, unknown> | undefined, field: string) {
  const fieldValue = data?.[field];
  return typeof fieldValue === 'string' ||
    typeof fieldValue === 'number' ||
    typeof fieldValue === 'boolean'
    ? fieldValue
    : undefined;
}

function displayName(asset: Asset) {
  const name = value(asset.resource?.data, 'displayName') ?? value(asset.resource?.data, 'name');
  return typeof name === 'string' ? name.split('/').at(-1) : asset.name.split('/').at(-1);
}

export class GoogleCloudInventory implements CapabilityAdapter {
  readonly provider = 'google-cloud';

  constructor(
    readonly capability: GoogleInventoryScope,
    private readonly options: CloudInventoryOptions,
  ) {}

  async inventory(account?: AccountName): Promise<InventoryReport> {
    const { googleCloudProjectId: project, googleCloudServiceAccountKey } = requireCredentials(
      this.options.credentials.get(this.capability, account),
      this.provider,
      this.capability,
      ['googleCloudProjectId', 'googleCloudServiceAccountKey'],
    );
    const request = this.options.fetch ?? fetch;
    const token = await serviceToken(googleCloudServiceAccountKey, request);
    const url = new URL(
      `https://cloudasset.googleapis.com/v1/projects/${encodeURIComponent(project)}/assets`,
    );
    url.searchParams.set('contentType', 'RESOURCE');
    url.searchParams.set('pageSize', '500');
    for (const type of scopeTypes[this.capability]) url.searchParams.append('assetTypes', type);
    const resources: InventoryResource[] = [];
    const seen = new Set<string>();
    let cursor: string | undefined;
    do {
      if (cursor) url.searchParams.set('pageToken', cursor);
      const response = await request(url.href, {
        headers: { authorization: `Bearer ${token}` },
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      });
      const page = await jsonResult<AssetPage>(response, 'Google Cloud Asset Inventory');
      for (const asset of page.assets ?? []) {
        const data = asset.resource?.data;
        resources.push({
          id: asset.name,
          name: displayName(asset),
          kind: asset.assetType.split('/').at(-1) ?? 'google-resource',
          consoleUrl: `https://console.cloud.google.com/asset-inventory?project=${encodeURIComponent(project)}`,
          ...inventoryMetadata({
            Project: project,
            'Resource type': asset.assetType,
            Region: asset.resource?.location,
            Description: value(data, 'description'),
            'API version': asset.resource?.version,
            Updated: asset.updateTime,
            Created: value(data, 'createTime') ?? value(data, 'creationTimestamp'),
            Status: value(data, 'status') ?? value(data, 'state'),
            'Storage class': value(data, 'storageClass'),
            'Database version': value(data, 'databaseVersion'),
            'Machine type': value(data, 'machineType'),
            'Size (GB)': value(data, 'sizeGb'),
            Enabled: value(data, 'enabled'),
            Topic: value(data, 'topic'),
          }),
        });
      }
      cursor = page.nextPageToken;
      if (cursor && seen.has(cursor)) break;
      if (cursor) seen.add(cursor);
    } while (cursor);
    return { resources, headroom: 'unknown' };
  }
}

export const googleInventoryScopes = Object.keys(scopeTypes) as GoogleInventoryScope[];
