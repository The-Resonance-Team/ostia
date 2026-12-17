import type {
  AwsListResources,
  AwsListResourcesInput,
  AwsListResourcesOutput,
} from '../../../src/modules/aws/cloud-control';

/** The AWS scenarios the integration suite replays. */
export type AwsUpstreamScenario =
  | 'ok'
  | 'partial'
  | 'unauthorized'
  | 'forbidden'
  | 'rate-limit'
  | 'timeout'
  | 'upstream'
  | 'repeated';

function sdkError(status: number, name: string, message: string): Error {
  return Object.assign(new Error(message), { name, $metadata: { httpStatusCode: status } });
}

/**
 * A stand-in for Cloud Control ListResources.
 *
 * EC2 instances span two NextToken pages; every other type answers one
 * resource. `partial` denies the S3 bucket type only, so the storage service is
 * partial while the others keep their resources. `repeated` never advances a
 * cursor, which the adapter's repeat guard must stop.
 */
export function awsUpstream(scenario: AwsUpstreamScenario = 'ok') {
  const calls: AwsListResourcesInput[] = [];
  let sequence = 0;
  const list: AwsListResources = async (input): Promise<AwsListResourcesOutput> => {
    calls.push(input);
    if (scenario === 'unauthorized')
      throw sdkError(401, 'UnrecognizedClientException', 'invalid key');
    if (scenario === 'forbidden') throw sdkError(403, 'AccessDeniedException', 'denied');
    if (scenario === 'rate-limit') throw sdkError(429, 'ThrottlingException', 'slow down');
    if (scenario === 'timeout')
      throw Object.assign(new Error('timed out'), { name: 'TimeoutError' });
    if (scenario === 'upstream') throw sdkError(502, 'ServiceUnavailable', 'bad gateway');
    if (scenario === 'partial' && input.TypeName === 'AWS::S3::Bucket')
      throw sdkError(403, 'AccessDeniedException', 'denied');
    if (scenario === 'repeated' && input.TypeName === 'AWS::EC2::Instance')
      return { ResourceDescriptions: [], NextToken: 'same' };
    if (input.TypeName === 'AWS::EC2::Instance') {
      return input.NextToken === undefined
        ? {
            ResourceDescriptions: [
              {
                Identifier: 'i-first',
                Properties: JSON.stringify({
                  InstanceType: 't3.micro',
                  MasterUserPassword: 'do-not-expose',
                }),
              },
            ],
            NextToken: 'page-2',
          }
        : {
            ResourceDescriptions: [
              { Identifier: 'i-second', Properties: JSON.stringify({ InstanceType: 't3.small' }) },
            ],
          };
    }
    sequence += 1;
    return {
      ResourceDescriptions: [
        {
          Identifier: `${input.TypeName}-${sequence}`,
          Properties: JSON.stringify({}),
        },
      ],
    };
  };
  return { calls, list };
}
