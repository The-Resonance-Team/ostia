import {
  CloudControlClient,
  ListResourcesCommand,
  type ListResourcesCommandInput,
} from '@aws-sdk/client-cloudcontrol';
import type { AwsService } from '@ostia/contracts';
import type { AwsAccountDocument } from './account';
import { AwsApiError } from './errors';

/** A fetch-shaped list call: the SDK satisfies it, a test stub can too. */
export type AwsListResourcesInput = {
  readonly TypeName: string;
  readonly NextToken?: string;
  readonly MaxResults?: number;
};

export type AwsResourceDescription = {
  readonly Identifier?: string;
  readonly Properties?: string;
};

export type AwsListResourcesOutput = {
  readonly ResourceDescriptions?: readonly AwsResourceDescription[];
  readonly NextToken?: string;
};

export type AwsListResources = (input: AwsListResourcesInput) => Promise<AwsListResourcesOutput>;

/** The Cloud Control types one service reads, and the inventory kind each becomes. */
export const AWS_TYPES_BY_SERVICE = {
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
} as const satisfies Record<AwsService, Record<string, string>>;

const UNAUTHORIZED_NAMES = new Set([
  'UnrecognizedClientException',
  'InvalidClientTokenId',
  'SignatureDoesNotMatch',
  'AuthFailure',
  'MissingAuthenticationToken',
  'InvalidSignatureException',
]);
const FORBIDDEN_NAMES = new Set([
  'AccessDenied',
  'AccessDeniedException',
  'UnauthorizedOperation',
  'Forbidden',
  'AuthorizationError',
]);
const RATE_LIMIT_NAMES = new Set(['ThrottlingException', 'TooManyRequestsException', 'Throttling']);

/** Classify an SDK failure without ever reading the secret back out. */
export function classifyAwsError(error: unknown, operation: string): AwsApiError {
  if (error instanceof AwsApiError) return error;
  const record = (error ?? {}) as {
    name?: string;
    message?: string;
    $metadata?: { httpStatusCode?: number };
  };
  const status = record.$metadata?.httpStatusCode;
  const name = record.name ?? '';
  const detail = record.message ? `: ${record.message}` : '';
  if (status === 401 || UNAUTHORIZED_NAMES.has(name))
    return new AwsApiError('unauthorized', `${operation} was not authorized${detail}`, {
      status: status ?? 401,
      cause: error,
    });
  if (status === 403 || FORBIDDEN_NAMES.has(name))
    return new AwsApiError('forbidden', `${operation} was denied${detail}`, {
      status: status ?? 403,
      cause: error,
    });
  if (status === 429 || RATE_LIMIT_NAMES.has(name))
    return new AwsApiError('rate-limited', `${operation} was rate limited${detail}`, {
      status: status ?? 429,
      cause: error,
    });
  if (name === 'TimeoutError' || name === 'AbortError')
    return new AwsApiError('timeout', `${operation} timed out`, { cause: error });
  if (status !== undefined && status >= 500)
    return new AwsApiError('upstream', `${operation} failed with ${status}${detail}`, {
      status,
      cause: error,
    });
  return new AwsApiError('network', `${operation} could not reach AWS${detail}`, { cause: error });
}

/**
 * Run one read against Cloud Control.
 *
 * The SDK client is created only for the call (and always destroyed); a test
 * passes its own list function instead and no client is created.
 */
export async function withCloudControl<T>(
  document: AwsAccountDocument,
  override: AwsListResources | undefined,
  run: (list: AwsListResources) => Promise<T>,
): Promise<T> {
  const client = override
    ? undefined
    : new CloudControlClient({
        region: document.scope.region,
        credentials: {
          accessKeyId: document.accessKeyId,
          secretAccessKey: document.secretAccessKey,
          ...(document.sessionToken === undefined ? {} : { sessionToken: document.sessionToken }),
        },
        maxAttempts: 2,
      });
  try {
    const list: AwsListResources =
      override ??
      ((input) =>
        client!.send(new ListResourcesCommand(input as ListResourcesCommandInput), {
          abortSignal: AbortSignal.timeout(10_000),
        }));
    return await run(list);
  } finally {
    client?.destroy();
  }
}
