import { expect, test } from 'bun:test';
import { generateKeyPairSync } from 'node:crypto';
import { AwsCloudInventory } from './aws.adapter';
import { AzureInventory } from './azure.adapter';
import { GoogleCloudInventory } from './google.adapter';

test('AWS Cloud Control paginates inventory and retains successful resource types', async () => {
  const adapter = new AwsCloudInventory(
    'database',
    {
      credentials: {
        get: () => ({
          awsAccessKeyId: 'fixture',
          awsSecretAccessKey: 'fixture',
          awsRegion: 'us-east-1',
        }),
      },
    },
    async ({ TypeName, NextToken }) => {
      if (TypeName === 'AWS::DynamoDB::Table') throw new Error('permission denied');
      return {
        $metadata: {},
        NextToken: NextToken ? undefined : 'next',
        ResourceDescriptions: [
          {
            Identifier: NextToken ? 'second' : 'first',
            Properties: JSON.stringify({ Engine: 'postgres', MasterUserPassword: 'do-not-expose' }),
          },
        ],
      };
    },
  );
  const report = await adapter.inventory('work');
  expect(report.resources.map(({ id, metadata }) => [id, metadata?.Engine])).toEqual([
    ['first', 'postgres'],
    ['second', 'postgres'],
  ]);
  expect(report.warnings).toHaveLength(1);
  expect(JSON.stringify(report)).not.toContain('do-not-expose');
});

test('Azure authenticates each account and filters resources into the matching service', async () => {
  const adapter = new AzureInventory('ai', {
    credentials: {
      get: (_, account) => {
        expect(account).toBe('work');
        return {
          azureTenantId: 'fixture-tenant',
          azureClientId: 'fixture-client',
          azureClientSecret: 'fixture-secret',
          azureSubscriptionId: 'work-subscription',
        };
      },
    },
    fetch: async (input, init) => {
      const url = new URL(input);
      if (url.hostname === 'login.microsoftonline.com') {
        expect(url.pathname).toBe('/fixture-tenant/oauth2/token');
        expect(init?.body).toBeInstanceOf(URLSearchParams);
        return Response.json({ access_token: 'fixture-bearer' });
      }
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer fixture-bearer');
      expect(url.pathname).toBe('/subscriptions/work-subscription/resources');
      return Response.json({
        value: [
          {
            id: '/subscriptions/work-subscription/resourceGroups/work/providers/Microsoft.CognitiveServices/accounts/models',
            type: 'Microsoft.CognitiveServices/accounts',
            name: 'Models',
            location: 'eastus',
            sku: { name: 'S0' },
          },
          { id: 'other', type: 'Microsoft.Compute/virtualMachines' },
        ],
      });
    },
  });
  expect(await adapter.inventory('work')).toMatchObject({
    resources: [{ name: 'Models', metadata: { SKU: 'S0', Location: 'eastus' } }],
  });
});

test('Google queries the selected project and capability, projecting only inventory fields', async () => {
  const { privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  const adapter = new GoogleCloudInventory('storage', {
    credentials: {
      get: () => ({
        googleCloudProjectId: 'fixture-project',
        googleCloudServiceAccountKey: JSON.stringify({
          client_email: 'fixture@example.test',
          private_key: privateKey,
        }),
      }),
    },
    fetch: async (input, init) => {
      const url = new URL(input);
      if (url.hostname === 'oauth2.googleapis.com') {
        const body = init?.body;
        if (!(body instanceof URLSearchParams)) throw new Error('Expected an OAuth form');
        const assertion = body.get('assertion')!;
        const claims = JSON.parse(Buffer.from(assertion.split('.')[1], 'base64url').toString());
        expect(claims.aud).toBe('https://oauth2.googleapis.com/token');
        expect(claims.iss).toBe('fixture@example.test');
        return Response.json({ access_token: 'fixture' });
      }
      expect(url.pathname).toBe('/v1/projects/fixture-project/assets');
      expect(url.searchParams.getAll('assetTypes')).toContain('storage.googleapis.com/Bucket');
      return Response.json({
        assets: [
          {
            name: '//storage.googleapis.com/project-media',
            assetType: 'storage.googleapis.com/Bucket',
            resource: {
              location: 'US',
              data: { storageClass: 'STANDARD', apiKey: 'do-not-expose' },
            },
          },
        ],
      });
    },
  });
  const report = await adapter.inventory();
  expect(report.resources).toMatchObject([
    { name: 'project-media', metadata: { 'Storage class': 'STANDARD', Region: 'US' } },
  ]);
  expect(JSON.stringify(report)).not.toContain('do-not-expose');
});
