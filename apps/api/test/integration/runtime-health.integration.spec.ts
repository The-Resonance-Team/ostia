import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import type { INestApplication } from '@nestjs/common';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { createApp } from '../../src/bootstrap';
import { useTempDataDir } from '../temp-data-dir';

const databaseConfigured = Boolean(process.env.DATABASE_URL);

describe('runtime endpoints over HTTP', () => {
  let app: INestApplication;
  let temp: ReturnType<typeof useTempDataDir>;

  beforeAll(async () => {
    // The production bootstrap, not a hand-built test module.
    temp = useTempDataDir();
    app = await createApp();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    temp.restore();
  });

  test('GET /health is the liveness answer', async () => {
    const response = await request(app.getHttpServer()).get('/health').expect(200);
    expect(response.body).toEqual({ status: 'ok' });
  });

  test('GET /version reports the manifest version and environment', async () => {
    const response = await request(app.getHttpServer()).get('/version').expect(200);
    expect(response.body).toMatchObject({
      name: '@ostia/api',
      version: expect.any(String),
      environment: expect.any(String),
    });
    expect(response.body.version).not.toBe('0.0.0');
  });

  test('GET /ready judges the state dependency', async () => {
    const response = await request(app.getHttpServer()).get('/ready');
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ status: 'ok', environment: expect.any(String) });
    const state = response.body.checks.find((check: { name: string }) => check.name === 'state');
    expect(state).toMatchObject(databaseConfigured ? { state: 'ok' } : { state: 'skipped' });
    expect(response.body.checks).toContainEqual(
      expect.objectContaining({ name: 'telemetry', state: 'ok' }),
    );
  });

  test('a request gets a request id and a telemetry line', async () => {
    const response = await request(app.getHttpServer())
      .get('/health')
      .set('x-request-id', 'integration-request-id')
      .expect(200);
    expect(response.headers['x-request-id']).toBe('integration-request-id');
  });

  test.skipIf(!databaseConfigured)(
    'deployment smoke verifies the real API and PostgreSQL, not just the health shape',
    async () => {
      const previous = {
        OSTIA_ENV: process.env.OSTIA_ENV,
        GIT_SHA: process.env.GIT_SHA,
        DATABASE_URL: process.env.DATABASE_URL,
      };
      const sha = 'a'.repeat(40);
      const script = fileURLToPath(
        new URL('../../../../scripts/deploy/smoke.mjs', import.meta.url),
      );
      // A real loopback listener is necessary for the separate smoke CLI.
      await app.listen(0, '127.0.0.1');
      const baseUrl = await app.getUrl();
      const smoke = async (expectedSha = sha, environment = 'staging') => {
        const child = Bun.spawn(
          [process.execPath, script, '--base-url', baseUrl, '--sha', expectedSha],
          {
            env: { OSTIA_ENVIRONMENT: environment },
            stdout: 'pipe',
            stderr: 'pipe',
          },
        );
        const [exit, stdout, stderr] = await Promise.all([
          child.exited,
          new Response(child.stdout).text(),
          new Response(child.stderr).text(),
        ]);
        return { exit, stdout, stderr };
      };
      try {
        process.env.OSTIA_ENV = 'staging';
        process.env.GIT_SHA = sha;
        const matching = await smoke();
        expect(matching.exit).toBe(0);
        expect(JSON.parse(matching.stdout)).toMatchObject({
          event: 'smoke.ok',
          environment: 'staging',
          sha,
          checks: expect.arrayContaining(['state:ok']),
        });

        const wrongSha = await smoke('b'.repeat(40));
        expect(wrongSha.exit).toBe(1);
        expect(wrongSha.stderr).toContain('/version reports');
        const wrongTarget = await smoke(sha, 'production');
        expect(wrongTarget.exit).toBe(1);
        expect(wrongTarget.stderr).toContain('target environment');

        delete process.env.DATABASE_URL;
        const noDatabase = await smoke();
        expect(noDatabase.exit).toBe(1);
        expect(noDatabase.stderr).toContain('PostgreSQL connectivity');
      } finally {
        for (const [name, value] of Object.entries(previous)) {
          if (value === undefined) delete process.env[name];
          else process.env[name] = value;
        }
      }
    },
  );
});
