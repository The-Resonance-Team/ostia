import { Test } from '@nestjs/testing';
import { expect, test } from 'bun:test';
import { HealthController } from './health.controller';

test('GET /health answers ok', async () => {
  const moduleRef = await Test.createTestingModule({
    controllers: [HealthController],
  }).compile();

  const controller = moduleRef.get(HealthController);

  expect(controller.check()).toEqual({ status: 'ok' });
});
