import { Injectable } from '@nestjs/common';
import type {
  GoogleCloudInventoryReport,
  GoogleCloudInventoryResource,
  GoogleCloudService,
  GoogleCloudServiceState,
} from '@ostia/contracts';
import type { GoogleCloudAccountDocument } from '../account';
import { GoogleCloudApiError, googleCloudFailureMessage } from '../errors';
import {
  GOOGLE_ASSET_BASE,
  googleAccessToken,
  googleAssetJson,
  googleServiceAccount,
  type GoogleCloudFetch,
} from '../http';
import { assetParent } from '../scope';

export type GoogleCloudInventoryOptions = {
  readonly fetch?: GoogleCloudFetch;
  readonly timeoutMs?: number;
};

/** The Cloud Asset Inventory types one service reads. */
export const GOOGLE_CLOUD_SCOPE_TYPES = {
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
} as const satisfies Record<GoogleCloudService, readonly string[]>;

const SERVICES: readonly GoogleCloudService[] = [
  'compute',
  'storage',
  'database',
  'queue',
  'ai',
  'monitoring',
];

type GoogleAsset = {
  readonly name: string;
  readonly assetType: string;
  readonly updateTime?: string;
  readonly resource?: {
    readonly location?: string;
    readonly version?: string;
    readonly data?: Record<string, unknown>;
  };
};

type AssetPage = {
  readonly assets?: readonly GoogleAsset[];
  readonly nextPageToken?: string;
};

/**
 * Google Cloud inventory for one Account.
 *
 * Each service is one Cloud Asset Inventory stream with pageToken paging and a
 * repeat guard. A service whose first page fails is reported unavailable while
 * the others keep their assets; a later page failure keeps what was read and
 * marks the service partial. A project scope and an organization scope differ
 * only in the asset parent, so the same asset is attributed to its project.
 */
@Injectable()
export class GoogleCloudInventoryService {
  private readonly fetchImpl: GoogleCloudFetch;
  private readonly timeoutMs: number;

  constructor(options: GoogleCloudInventoryOptions = {}) {
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  async inventory(
    document: GoogleCloudAccountDocument,
    service?: GoogleCloudService,
  ): Promise<GoogleCloudInventoryReport> {
    const requested = service === undefined ? SERVICES : [service];
    const token = await googleAccessToken(
      googleServiceAccount(document.serviceAccountKey),
      this.fetchImpl,
      this.timeoutMs,
    );
    const parent = assetParent(document.scope);
    const resources: GoogleCloudInventoryResource[] = [];
    const states: GoogleCloudServiceState[] = [];
    const warnings: string[] = [];
    const failures: unknown[] = [];
    let pages = 0;
    let succeeded = 0;
    for (const name of requested) {
      const url = new URL(`${GOOGLE_ASSET_BASE}/${parent}/assets`);
      url.searchParams.set('contentType', 'RESOURCE');
      url.searchParams.set('pageSize', '500');
      for (const type of GOOGLE_CLOUD_SCOPE_TYPES[name])
        url.searchParams.append('assetTypes', type);
      const seen = new Set<string>();
      let cursor: string | undefined;
      let servicePages = 0;
      let repeated = false;
      const serviceResources: GoogleCloudInventoryResource[] = [];
      try {
        do {
          if (cursor === undefined) url.searchParams.delete('pageToken');
          else url.searchParams.set('pageToken', cursor);
          const page = await googleAssetJson<AssetPage>({
            fetchImpl: this.fetchImpl,
            token,
            url: url.toString(),
            operation: 'Google Cloud Asset Inventory',
            timeoutMs: this.timeoutMs,
          });
          pages += 1;
          servicePages += 1;
          for (const asset of page.assets ?? [])
            serviceResources.push(resource(name, asset, document, parent));
          cursor = page.nextPageToken;
          if (cursor !== undefined && seen.has(cursor)) {
            repeated = true;
            break;
          }
          if (cursor !== undefined) seen.add(cursor);
        } while (cursor !== undefined);
      } catch (error) {
        const classified =
          error instanceof GoogleCloudApiError
            ? error
            : new GoogleCloudApiError('network', googleCloudFailureMessage(error));
        if (servicePages === 0) {
          failures.push(classified);
          warnings.push(`Google Cloud did not return ${name}: ${classified.message}`);
          states.push({ service: name, state: 'unavailable', message: classified.message });
          continue;
        }
        warnings.push(
          `Google Cloud stopped after ${servicePages} page(s) of ${name}: ${classified.message}`,
        );
        resources.push(...serviceResources);
        states.push({ service: name, state: 'partial', message: warnings.at(-1) });
        succeeded += 1;
        continue;
      }
      resources.push(...serviceResources);
      succeeded += 1;
      if (repeated) {
        warnings.push(`Google Cloud repeated a pageToken for ${name}; the list is incomplete.`);
        states.push({ service: name, state: 'partial', message: warnings.at(-1) });
      } else {
        states.push({ service: name, state: 'ok' });
      }
    }
    if (succeeded === 0 && failures.length > 0) throw failures[0];
    return {
      account: document.account,
      services: states,
      resources,
      partial: warnings.length > 0,
      warnings,
      pages,
    };
  }
}

function resource(
  service: GoogleCloudService,
  asset: GoogleAsset,
  document: GoogleCloudAccountDocument,
  parent: string,
): GoogleCloudInventoryResource {
  const data = asset.resource?.data;
  const project = document.scope.projectId ?? projectFromName(asset.name);
  return {
    id: asset.name,
    service,
    kind: asset.assetType.split('/').at(-1) ?? 'google-resource',
    name: displayName(asset),
    consoleUrl:
      document.scope.projectId === undefined
        ? `https://console.cloud.google.com/asset-inventory?organizationId=${encodeURIComponent(parent.split('/')[1] ?? '')}`
        : `https://console.cloud.google.com/asset-inventory?project=${encodeURIComponent(document.scope.projectId)}`,
    metadata: metadata({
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
  };
}

function projectFromName(name: string): string | undefined {
  return /projects\/([^/]+)/u.exec(name)?.[1];
}

function value(data: Record<string, unknown> | undefined, field: string) {
  const fieldValue = data?.[field];
  return typeof fieldValue === 'string' ||
    typeof fieldValue === 'number' ||
    typeof fieldValue === 'boolean'
    ? fieldValue
    : undefined;
}

function displayName(asset: GoogleAsset) {
  const name = value(asset.resource?.data, 'displayName') ?? value(asset.resource?.data, 'name');
  return typeof name === 'string' ? name.split('/').at(-1) : asset.name.split('/').at(-1);
}

function metadata(entries: Record<string, unknown>): Record<string, string | number | boolean> {
  const result: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(entries)) {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
      result[key] = value;
  }
  return result;
}
