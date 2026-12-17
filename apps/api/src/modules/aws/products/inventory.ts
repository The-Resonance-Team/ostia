import { Injectable } from '@nestjs/common';
import type {
  AwsInventoryReport,
  AwsInventoryResource,
  AwsService,
  AwsServiceState,
} from '@ostia/contracts';
import type { AwsAccountDocument } from '../account';
import {
  AWS_TYPES_BY_SERVICE,
  classifyAwsError,
  withCloudControl,
  type AwsListResources,
} from '../cloud-control';
import { awsFailureMessage } from '../errors';

export type AwsInventoryOptions = {
  readonly list?: AwsListResources;
};

const SERVICES: readonly AwsService[] = ['compute', 'storage', 'database'];

/**
 * AWS inventory for one Account.
 *
 * Cloud Control is read per resource type: each type follows NextToken with a
 * repeat guard, and a failed type keeps the other types' resources and names
 * the gap in a warning. A service is partial when one of its types failed and
 * unavailable when every type of that service failed; when no type at all
 * succeeded the first classified failure is thrown, never an empty success.
 */
@Injectable()
export class AwsInventoryService {
  constructor(private readonly options: AwsInventoryOptions = {}) {}

  async inventory(document: AwsAccountDocument, service?: AwsService): Promise<AwsInventoryReport> {
    const requested = service === undefined ? SERVICES : [service];
    const resources: AwsInventoryResource[] = [];
    const states: AwsServiceState[] = [];
    const warnings: string[] = [];
    const failures: unknown[] = [];
    let pages = 0;
    let succeeded = 0;
    await withCloudControl(document, this.options.list, async (list) => {
      for (const name of requested) {
        const types = Object.entries(AWS_TYPES_BY_SERVICE[name]);
        const serviceResources: AwsInventoryResource[] = [];
        const serviceWarnings: string[] = [];
        let failedTypes = 0;
        for (const [type, kind] of types) {
          try {
            const result = await listType(list, type, kind, document.scope.region);
            pages += result.pages;
            serviceResources.push(...result.resources);
            succeeded += 1;
            if (result.repeated)
              serviceWarnings.push(`AWS repeated a NextToken for ${type}; the list is incomplete.`);
          } catch (error) {
            const classified = classifyAwsError(error, `AWS ${type} list`);
            failedTypes += 1;
            failures.push(classified);
            serviceWarnings.push(`AWS did not return ${type}: ${awsFailureMessage(classified)}`);
          }
        }
        resources.push(...serviceResources);
        warnings.push(...serviceWarnings);
        states.push({
          service: name,
          state:
            failedTypes === types.length
              ? 'unavailable'
              : serviceWarnings.length > 0
                ? 'partial'
                : 'ok',
          ...(serviceWarnings[0] === undefined ? {} : { message: serviceWarnings[0] }),
        });
      }
    });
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

type ListTypeResult = {
  readonly resources: AwsInventoryResource[];
  readonly pages: number;
  readonly repeated: boolean;
};

async function listType(
  list: AwsListResources,
  type: string,
  kind: string,
  region: string,
): Promise<ListTypeResult> {
  const resources: AwsInventoryResource[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  let pages = 0;
  let repeated = false;
  do {
    const response = await list({
      TypeName: type,
      ...(cursor === undefined ? {} : { NextToken: cursor }),
    });
    pages += 1;
    for (const asset of response.ResourceDescriptions ?? []) {
      if (asset.Identifier)
        resources.push(resource(type, kind, asset.Identifier, region, asset.Properties));
    }
    const next = response.NextToken;
    if (next !== undefined && seen.has(next)) {
      repeated = true;
      break;
    }
    if (next !== undefined) seen.add(next);
    cursor = next;
  } while (cursor !== undefined);
  return { resources, pages, repeated };
}

function property(data: Record<string, unknown>, field: string) {
  const value = data[field];
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
    ? value
    : undefined;
}

function readProperties(value?: string): Record<string, unknown> {
  if (!value) return {};
  try {
    const parsed: unknown = JSON.parse(value);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/** One resource with only the projected inventory fields; never the raw model. */
function resource(
  type: string,
  kind: string,
  id: string,
  region: string,
  raw?: string,
): AwsInventoryResource {
  const data = readProperties(raw);
  const name = data.FunctionName ?? data.BucketName ?? data.DBInstanceIdentifier ?? data.TableName;
  return {
    id,
    service: serviceOf(type),
    kind,
    name: typeof name === 'string' ? name : id,
    metadata: metadata({
      Region: region,
      'Resource type': type,
      Runtime: property(data, 'Runtime'),
      Architecture: property(data, 'Architecture'),
      'Instance type': property(data, 'InstanceType'),
      'Volume type': property(data, 'VolumeType'),
      Capacity: property(data, 'Size'),
      Encrypted: property(data, 'Encrypted') ?? property(data, 'StorageEncrypted'),
      'Engine version': property(data, 'EngineVersion'),
      Engine: property(data, 'Engine'),
      'Storage type': property(data, 'StorageType'),
      'Allocated storage': property(data, 'AllocatedStorage'),
      'Billing mode': property(data, 'BillingMode'),
      'Table class': property(data, 'TableClass'),
    }),
  };
}

function serviceOf(type: string): AwsService {
  for (const [service, types] of Object.entries(AWS_TYPES_BY_SERVICE))
    if (type in types) return service as AwsService;
  return 'compute';
}

function metadata(entries: Record<string, unknown>): Record<string, string | number | boolean> {
  const result: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(entries)) {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
      result[key] = value;
  }
  return result;
}
