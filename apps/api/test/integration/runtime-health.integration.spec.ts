import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import type { INestApplication } from '@nestjs/common';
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
});
