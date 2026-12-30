import { expect, test } from 'bun:test';
import { deploymentReadiness } from './readiness.mjs';

const candidate = {
  OSTIA_ENVIRONMENT: 'staging',
  OSTIA_DEPLOY_ENABLED: 'true',
  OSTIA_API_URL: 'https://api.staging.example.com',
  DATABASE_CONFIGURED: 'true',
};

test('partial setup cannot enable migrations while hosting is disabled', () => {
  const result = deploymentReadiness({ ...candidate, OSTIA_DEPLOY_ENABLED: 'false' }, () => true);
  expect(result.enabled).toBe(false);
  expect(result.missing).toContain('OSTIA_DEPLOY_ENABLED');
});

test('preflight lists missing names without logging the supplied values', () => {
  const result = deploymentReadiness(
    {
      ...candidate,
      DATABASE_CONFIGURED: 'false',
      OSTIA_API_URL: 'https://example.invalid/fixture-private',
    },
    () => false,
  );
  expect(result.enabled).toBe(false);
  expect(result.missing).toEqual(['DATABASE_URL', 'OSTIA_API_URL', 'infra/staging/deploy.sh']);
  expect(JSON.stringify(result)).not.toContain('fixture-private');
});

test('a complete staging target needs its own adapter, database and HTTPS API origin', () => {
  const staging = (path) => path === 'infra/staging/deploy.sh';
  expect(deploymentReadiness(candidate, staging).enabled).toBe(true);
  expect(
    deploymentReadiness({ ...candidate, OSTIA_ENVIRONMENT: 'production' }, staging).enabled,
  ).toBe(false);
  for (const url of [
    '',
    'http://staging.example.com',
    'https://user:pass@staging.example.com',
    'https://staging.example.invalid',
  ]) {
    expect(deploymentReadiness({ ...candidate, OSTIA_API_URL: url }, staging).enabled).toBe(false);
  }
  expect(() =>
    deploymentReadiness({ ...candidate, OSTIA_ENVIRONMENT: 'other' }, staging),
  ).toThrow();
});
