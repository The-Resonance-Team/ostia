import {
  CloudControlClient,
  ListResourcesCommand,
  type ListResourcesCommandInput,
  type ListResourcesCommandOutput,
} from '@aws-sdk/client-cloudcontrol';
import type { AccountName } from '../../credentials/credentials';
import type {
  CapabilityAdapter,
  InventoryReport,
  InventoryResource,
} from '../../providers/capability-adapter';
import { isRecord } from '../../record';
import { requireCredentials } from '../credentials';
import { inventoryMetadata } from '../inventory-metadata';
import type { CloudInventoryOptions } from './types';

const typesByScope = {
  compute: {
    'AWS::EC2::Instance': 'ec2-instance',
    'AWS::Lambda::Function': 'lambda-function',
  },
  storage: {
    'AWS::S3::Bucket': 's3-bucket',
    'AWS::EC2::Volume': 'ebs-volume',
  },
  database: {
    'AWS::RDS::DBInstance': 'rds-instance',
    'AWS::DynamoDB::Table': 'dynamodb-table',
  },
} as const;

export type AwsInventoryScope = keyof typeof typesByScope;
type ListResources = (input: ListResourcesCommandInput) => Promise<ListResourcesCommandOutput>;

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
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function resource(
  type: string,
  kind: string,
  id: string,
  region: string,
  raw?: string,
): InventoryResource {
  const data = readProperties(raw);
  const name = data.FunctionName ?? data.BucketName ?? data.DBInstanceIdentifier ?? data.TableName;
  return {
    id,
    kind,
    name: typeof name === 'string' ? name : id,
    ...inventoryMetadata({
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

async function listType(list: ListResources, type: string, kind: string, region: string) {
  const resources: InventoryResource[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  do {
    const response = await list({ TypeName: type, NextToken: cursor });
    for (const asset of response.ResourceDescriptions ?? []) {
      if (asset.Identifier)
        resources.push(resource(type, kind, asset.Identifier, region, asset.Properties));
    }
    cursor = response.NextToken;
    if (cursor && seen.has(cursor)) break;
    if (cursor) seen.add(cursor);
  } while (cursor);
  return resources;
}

export class AwsCloudInventory implements CapabilityAdapter {
  readonly provider = 'aws';

  constructor(
    readonly capability: AwsInventoryScope,
    private readonly options: CloudInventoryOptions,
    private readonly listOverride?: ListResources,
  ) {}

  async inventory(account?: AccountName): Promise<InventoryReport> {
    const credentials = this.options.credentials.get(this.capability, account);
    const { awsAccessKeyId, awsSecretAccessKey, awsRegion } = requireCredentials(
      credentials,
      this.provider,
      this.capability,
      ['awsAccessKeyId', 'awsSecretAccessKey', 'awsRegion'],
    );
    const client = this.listOverride
      ? undefined
      : new CloudControlClient({
          region: awsRegion,
          credentials: {
            accessKeyId: awsAccessKeyId,
            secretAccessKey: awsSecretAccessKey,
            sessionToken: credentials.awsSessionToken || undefined,
          },
          maxAttempts: 2,
        });
    const list: ListResources =
      this.listOverride ??
      ((input) =>
        client!.send(new ListResourcesCommand(input), { abortSignal: AbortSignal.timeout(10000) }));
    const types = Object.entries(typesByScope[this.capability]);
    try {
      const results = await Promise.allSettled(
        types.map(([type, kind]) => listType(list, type, kind, awsRegion)),
      );
      const successful = results.filter((result) => result.status === 'fulfilled');
      if (!successful.length) {
        const status = results
          .flatMap((result) =>
            result.status === 'rejected' ? [result.reason?.$metadata?.httpStatusCode] : [],
          )
          .find((value) => value === 401 || value === 403);
        throw new Error(
          `AWS Cloud Control inventory failed${status ? ` (${status})` : ''}. Check the region and read permissions.`,
        );
      }
      const warnings = results.flatMap((result, index) =>
        result.status === 'rejected'
          ? [`AWS did not return ${types[index][0]} in the selected region.`]
          : [],
      );
      return {
        resources: successful.flatMap((result) => result.value),
        headroom: 'unknown',
        ...(warnings.length ? { warnings } : {}),
      };
    } finally {
      client?.destroy();
    }
  }
}

export const awsInventoryScopes = Object.keys(typesByScope) as AwsInventoryScope[];
