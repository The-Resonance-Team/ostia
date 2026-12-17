import { describe, expect, test } from 'bun:test';
import { AWS_FIXTURE } from '@ostia/contracts';
import type { AwsAccountDocument } from '../../src/modules/aws/account';
import { AwsConnectionService } from '../../src/modules/aws/connection-service';
import { AwsActions } from '../../src/modules/aws/products/actions';
import { AwsDetailService } from '../../src/modules/aws/products/detail';
import { AwsInventoryService } from '../../src/modules/aws/products/inventory';
import { awsUpstream, type AwsUpstreamScenario } from '../support/fixtures/aws-upstream';

const document: AwsAccountDocument = {
  account: 'apps',
  accessKeyId: AWS_FIXTURE.accessKeyId,
  secretAccessKey: AWS_FIXTURE.secretAccessKey,
  scope: { region: AWS_FIXTURE.region },
};

const inventory = (scenario: AwsUpstreamScenario) =>
  new AwsInventoryService({ list: awsUpstream(scenario).list });

describe('AWS upstream replay', () => {
  test('a healthy answer reads every service and follows NextToken per type', async () => {
    const upstream = awsUpstream('ok');
    const report = await new AwsInventoryService({ list: upstream.list }).inventory(document);
    expect(report.resources.map(({ id }) => id)).toContain('i-first');
    expect(report.resources.map(({ id }) => id)).toContain('i-second');
    expect(report.services).toEqual([
      { service: 'compute', state: 'ok' },
      { service: 'storage', state: 'ok' },
      { service: 'database', state: 'ok' },
    ]);
    expect(report.partial).toBe(false);
    // EC2 needs two pages; the five other types need one each.
    expect(report.pages).toBe(7);
    expect(
      upstream.calls.filter(({ TypeName }) => TypeName === 'AWS::EC2::Instance')[1]?.NextToken,
    ).toBe('page-2');
  });

  test('a denied resource type keeps the other types and marks the service partial', async () => {
    const report = await inventory('partial').inventory(document);
    expect(report.partial).toBe(true);
    expect(report.services).toEqual([
      { service: 'compute', state: 'ok' },
      { service: 'storage', state: 'partial', message: expect.stringMatching(/AWS::S3::Bucket/u) },
      { service: 'database', state: 'ok' },
    ]);
    expect(report.warnings[0]).toMatch(/AWS::S3::Bucket/u);
    // The other storage type (EBS volumes) is still present.
    expect(report.resources.some(({ kind }) => kind === 'ebs-volume')).toBe(true);
  });

  test('a repeated NextToken stops the list and records the warning', async () => {
    const report = await inventory('repeated').inventory(document);
    expect(report.partial).toBe(true);
    expect(report.warnings[0]).toMatch(/repeated a NextToken/u);
  });

  test('every type failing is an error with the original classification', async () => {
    for (const scenario of [
      'unauthorized',
      'forbidden',
      'timeout',
      'rate-limit',
      'upstream',
    ] as const) {
      await expect(inventory(scenario).inventory(document)).rejects.toMatchObject({
        kind: scenario === 'rate-limit' ? 'rate-limited' : scenario,
      });
    }
  });

  test('a resource with a permitted read never exposes the raw properties', async () => {
    const report = await inventory('ok').inventory(document);
    expect(JSON.stringify(report)).not.toContain('do-not-expose');
    expect(report.resources.find(({ id }) => id === 'i-first')?.metadata?.['Instance type']).toBe(
      't3.micro',
    );
  });

  test('one service can be read alone', async () => {
    const report = await inventory('ok').inventory(document, 'database');
    expect(report.services.map(({ service }) => service)).toEqual(['database']);
    expect(report.resources.every(({ service }) => service === 'database')).toBe(true);
  });
});

describe('AWS detail and actions', () => {
  test('a listed resource becomes an available section; an unknown one says so', async () => {
    const detail = new AwsDetailService(new AwsInventoryService({ list: awsUpstream('ok').list }));
    const found = await detail.detail(document, 'i-first', 'compute');
    expect(found.sections[0]).toMatchObject({ label: 'Resource', status: 'available' });
    const missing = await detail.detail(document, 'i-unknown', 'compute');
    expect(missing.sections[0]).toMatchObject({ label: 'Resource', status: 'unavailable' });
  });

  test('a partial inventory adds its warnings to the detail', async () => {
    const detail = new AwsDetailService(
      new AwsInventoryService({ list: awsUpstream('partial').list }),
    );
    const found = await detail.detail(document, 'i-first');
    expect(found.sections.map(({ label }) => label)).toEqual(['Resource', 'Warnings']);
  });

  test('every baseline write action stays unsupported with a reason', async () => {
    const actions = new AwsActions();
    for (const action of [
      'invoke-function',
      'read-object',
      'query-database',
      'read-table',
    ] as const) {
      const result = await actions.act(document, { action });
      expect(result.supported).toBe(false);
      expect(result.reason).toMatch(/configuration-only/u);
    }
    await expect(actions.act(document, { action: 'not-an-action' as never })).rejects.toThrow(
      /Unknown AWS action/u,
    );
  });

  test('verify separates a rejected key pair from an unavailable read', async () => {
    expect(
      await new AwsConnectionService({ list: awsUpstream('ok').list }).verify(document),
    ).toMatchObject({ state: 'verified' });
    expect(
      await new AwsConnectionService({ list: awsUpstream('forbidden').list }).verify(document),
    ).toMatchObject({ state: 'rejected' });
    expect(
      await new AwsConnectionService({ list: awsUpstream('rate-limit').list }).verify(document),
    ).toMatchObject({ state: 'unavailable' });
  });
});
