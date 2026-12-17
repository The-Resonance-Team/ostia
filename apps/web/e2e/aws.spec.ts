import { expect, test, type Page } from '@playwright/test';
import { settings } from './services.fixtures';

const headers = { 'access-control-allow-origin': '*' };
const account = 'apps';

function isApi(request: import('@playwright/test').Request, pathname: string) {
  const url = new URL(request.url());
  return (
    url.pathname.endsWith(pathname) &&
    !url.searchParams.has('_rsc') &&
    request.resourceType() !== 'document'
  );
}

const fields = [
  {
    provider: 'aws',
    account,
    capability: 'compute',
    field: 'awsAccessKeyId',
    configured: true,
    required: true,
    source: 'file',
  },
  {
    provider: 'aws',
    account,
    capability: 'compute',
    field: 'awsRegion',
    configured: true,
    required: true,
    source: 'file',
  },
];

async function mockShell(page: Page) {
  await page.route('**/settings', (route) =>
    isApi(route.request(), '/settings')
      ? route.fulfill({
          json: {
            ...settings,
            credentials: {
              ...settings.credentials,
              accounts: [{ provider: 'aws', account, email: null, note: null }],
              fields,
            },
          },
          headers,
        })
      : route.continue(),
  );
  await page.route('**/settings/aws-connection/accounts', (route) =>
    isApi(route.request(), '/settings/aws-connection/accounts')
      ? route.fulfill({
          json: {
            configured: true,
            accounts: [{ account, configured: true, scope: { region: 'us-east-1' } }],
            checkedAt: '2026-12-17T00:00:00.000Z',
          },
          headers,
        })
      : route.continue(),
  );
}

test('AWS connect shows the Hub credential fields and the region scope', async ({ page }) => {
  await mockShell(page);
  await page.route('**/aws/products/inventory*', (route) =>
    route.fulfill({
      json: {
        account,
        services: [{ service: 'compute', state: 'ok' }],
        resources: [
          {
            id: 'i-1',
            service: 'compute',
            kind: 'ec2-instance',
            name: 'web',
            metadata: { Region: 'us-east-1', 'Instance type': 't3.micro' },
          },
        ],
        partial: false,
        warnings: [],
        pages: 1,
      },
      headers,
    }),
  );
  await page.goto('/connections/aws?account=apps');
  await expect(page.getByRole('textbox', { name: 'AWS Access Key ID' })).toBeVisible();
  await expect(page.getByText('scope: region us-east-1')).toBeVisible();
  await expect(page.getByText('web')).toBeVisible();
  await expect(page.getByText('Instance type: t3.micro')).toBeVisible();
  await expect(page.getByText('1 resource(s) in 1 page(s)')).toBeVisible();
});

test('AWS verify shows the verified state from a bounded read', async ({ page }) => {
  await mockShell(page);
  await page.route('**/aws/products/inventory*', (route) =>
    route.fulfill({
      json: {
        account,
        services: [{ service: 'compute', state: 'ok' }],
        resources: [],
        partial: false,
        warnings: [],
        pages: 1,
      },
      headers,
    }),
  );
  await page.route('**/settings/aws-connection/verify*', (route) =>
    isApi(route.request(), '/settings/aws-connection/verify')
      ? route.fulfill({
          json: {
            state: 'verified',
            message: 'AWS accepted the credentials for region us-east-1.',
            checkedAt: '2026-12-17T00:00:00.000Z',
          },
          headers,
        })
      : route.continue(),
  );
  await page.goto('/connections/aws?account=apps');
  await page.getByRole('button', { name: 'Verify' }).click();
  await expect(page.getByText('verified', { exact: true })).toBeVisible();
  await expect(page.getByText('AWS accepted the credentials for region us-east-1.')).toBeVisible();
});

test('a partial AWS inventory keeps its resources and shows the warning', async ({ page }) => {
  await mockShell(page);
  await page.route('**/aws/products/inventory*', (route) =>
    route.fulfill({
      json: {
        account,
        services: [
          { service: 'compute', state: 'ok' },
          { service: 'storage', state: 'partial', message: 'AWS did not return AWS::S3::Bucket' },
        ],
        resources: [{ id: 'i-1', service: 'compute', kind: 'ec2-instance', name: 'web' }],
        partial: true,
        warnings: ['AWS did not return AWS::S3::Bucket: AWS AWS::S3::Bucket list was denied'],
        pages: 3,
      },
      headers,
    }),
  );
  await page.goto('/connections/aws?account=apps');
  await expect(page.getByText('partial', { exact: true })).toBeVisible();
  await expect(
    page.getByText('AWS did not return AWS::S3::Bucket: AWS AWS::S3::Bucket list was denied'),
  ).toBeVisible();
  await expect(page.getByText('web')).toBeVisible();
});
