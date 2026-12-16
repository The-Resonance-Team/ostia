import { expect, test } from '@playwright/test';

test('the Ostia shell renders', async ({ page }) => {
  const response = await page.goto('/');
  expect(response?.status()).toBe(200);
  await expect(page.getByRole('heading', { level: 1, name: 'Ostia' })).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Control plane migration in progress' }),
  ).toBeVisible();
});

test('the web runtime reports health and version', async ({ request }) => {
  const health = await request.get('/api/health');
  expect(health.ok()).toBe(true);
  expect(await health.json()).toMatchObject({ status: 'ok', service: '@ostia/web' });

  const version = await request.get('/api/version');
  expect(version.ok()).toBe(true);
  expect(await version.json()).toMatchObject({ name: '@ostia/web', version: expect.any(String) });
});
