import { describe, expect, test } from 'bun:test';
import type { AwsAccountDocument } from './account';
import { AwsConnectionService } from './connection-service';
import { AwsConnectionError } from './errors';

const document: AwsAccountDocument = {
  account: 'apps',
  accessKeyId: 'fixture-aws-access-key',
  secretAccessKey: 'fixture-aws-secret-key',
  scope: { region: 'us-east-1' },
};

describe('AwsConnectionService', () => {
  test('connect keeps the existing region and session token when the request omits them', () => {
    const service = new AwsConnectionService();
    const existing = { ...document, sessionToken: 'fixture-aws-session-token' };
    const result = service.connect(existing, {
      account: 'apps',
      awsAccessKeyId: 'fixture-aws-next-key',
      awsSecretAccessKey: 'fixture-aws-next-secret',
    });
    expect(result.document.scope).toEqual({ region: 'us-east-1' });
    expect(result.document.sessionToken).toBe('fixture-aws-session-token');
    expect(result.status).toEqual({
      account: 'apps',
      configured: true,
      scope: { region: 'us-east-1' },
    });
  });

  test('connect refuses a reserved account label, a short key and a missing first region', () => {
    const service = new AwsConnectionService();
    expect(() =>
      service.connect(undefined, {
        account: 'default',
        awsAccessKeyId: 'fixture-aws-access-key',
        awsSecretAccessKey: 'fixture-aws-secret-key',
        scope: { region: 'us-east-1' },
      }),
    ).toThrow(AwsConnectionError);
    expect(() =>
      service.connect(undefined, {
        account: 'apps',
        awsAccessKeyId: 'short',
        awsSecretAccessKey: 'fixture-aws-secret-key',
        scope: { region: 'us-east-1' },
      }),
    ).toThrow(AwsConnectionError);
    expect(() =>
      service.connect(undefined, {
        account: 'apps',
        awsAccessKeyId: 'fixture-aws-access-key',
        awsSecretAccessKey: 'fixture-aws-secret-key',
      }),
    ).toThrow(AwsConnectionError);
  });

  test('the region scope is validated before it is stored', () => {
    const service = new AwsConnectionService();
    expect(() => service.setScope(document, { region: 'Not A Region' })).toThrow(
      AwsConnectionError,
    );
    expect(service.setScope(document, { region: 'ap-southeast-1' }).document.scope).toEqual({
      region: 'ap-southeast-1',
    });
  });

  test('verify accepts a working key pair with one bounded read', async () => {
    const calls: unknown[] = [];
    const service = new AwsConnectionService({
      list: async (input) => {
        calls.push(input);
        return { ResourceDescriptions: [{ Identifier: 'i-1' }] };
      },
      now: () => new Date('2026-12-17T00:00:00Z'),
    });
    expect(await service.verify(document)).toMatchObject({
      state: 'verified',
      message: 'AWS accepted the credentials for region us-east-1.',
      checkedAt: '2026-12-17T00:00:00.000Z',
    });
    expect(calls).toEqual([{ TypeName: 'AWS::EC2::Instance', MaxResults: 1 }]);
  });

  test('verify calls 401/403 a rejection and 429/timeout unavailable, never the reverse', async () => {
    const rejected = (status: number, name: string) =>
      new AwsConnectionService({
        list: async () => {
          throw Object.assign(new Error('denied'), { name, $metadata: { httpStatusCode: status } });
        },
      });
    expect(await rejected(401, 'UnrecognizedClientException').verify(document)).toMatchObject({
      state: 'rejected',
    });
    expect(await rejected(403, 'AccessDeniedException').verify(document)).toMatchObject({
      state: 'rejected',
    });
    expect(await rejected(429, 'ThrottlingException').verify(document)).toMatchObject({
      state: 'unavailable',
    });
    const timedOut = new AwsConnectionService({
      list: async () => {
        throw Object.assign(new Error('timeout'), { name: 'TimeoutError' });
      },
    });
    expect(await timedOut.verify(document)).toMatchObject({ state: 'unavailable' });
  });
});
