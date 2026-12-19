import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DISABLED_PROVIDER_NAMES, PROVIDER_NAMES } from '@ostia/contracts';
import { createApp } from '../../src/bootstrap';
import { useTempDataDir } from '../temp-data-dir';

const disabled = new Set<string>(DISABLED_PROVIDER_NAMES);
const servedNames = PROVIDER_NAMES.filter((name) => !disabled.has(name));

describe('GET /providers over HTTP', () => {
  let app: INestApplication;
  let temp: ReturnType<typeof useTempDataDir>;

  beforeAll(async () => {
    temp = useTempDataDir();
    app = await createApp();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    temp.restore();
  });

  test('the directory is the composition root registrations', async () => {
    const response = await request(app.getHttpServer()).get('/providers').expect(200);
    expect(response.body.map((entry: { name: string }) => entry.name)).toEqual([...servedNames]);
  });

  test('a temporarily disabled Provider is absent and serves no route', async () => {
    const response = await request(app.getHttpServer()).get('/providers').expect(200);
    expect(response.body.map((entry: { name: string }) => entry.name)).not.toContain(
      'oracle-cloud',
    );
    // Both Oracle Cloud modules stay in the repository, but neither is mounted.
    await request(app.getHttpServer())
      .get('/settings/oracle-cloud-connection/accounts')
      .expect(404);
    await request(app.getHttpServer()).get('/oracle-cloud/products/inventory').expect(404);
  });

  test('every entry carries a state and a reason, never secret material', async () => {
    const response = await request(app.getHttpServer()).get('/providers').expect(200);
    for (const entry of response.body) {
      expect(entry.state).toBeString();
      expect(entry.detail).toBeString();
      expect(entry).not.toHaveProperty('credentials');
      expect(entry).not.toHaveProperty('fields');
    }
  });
});
