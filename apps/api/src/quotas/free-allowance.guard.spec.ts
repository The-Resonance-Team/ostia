import { describe, expect, test } from 'bun:test';
import { HttpException, type ExecutionContext } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import type { QuotaSnapshot } from './quota';
import {
  FreeAllowanceGuard,
  isFreeExhausted,
  type FreeAllowanceScope,
} from './free-allowance.guard';
import type { QuotaTracker } from './quota-tracker';

function snapshot(headroomPercent: number | null): QuotaSnapshot {
  return {
    provider: 'cloudflare',
    account: 'default',
    capability: 'database',
    headroomPercent,
    usage:
      headroomPercent === null
        ? null
        : { limit: 100, used: 100 - headroomPercent, remaining: headroomPercent },
  };
}

function context(body: unknown): ExecutionContext {
  return {
    getHandler: () => () => undefined,
    getClass: () =>
      class Controller {
        readonly kind = 'test';
      },
    switchToHttp: () => ({ getRequest: () => ({ body }) }),
  } as unknown as ExecutionContext;
}

function guard(scope: FreeAllowanceScope | undefined, snapshots: QuotaSnapshot[]) {
  const reflector = { getAllAndOverride: () => scope } as unknown as Reflector;
  const quotas = { snapshots: async () => snapshots } as unknown as QuotaTracker;
  return new FreeAllowanceGuard(quotas, reflector);
}

describe('isFreeExhausted', () => {
  test('is true only when every Account has zero headroom', () => {
    expect(isFreeExhausted([snapshot(0), snapshot(0)])).toBe(true);
  });

  test('is false for an empty list, an unknown quota, or any headroom', () => {
    expect(isFreeExhausted([])).toBe(false);
    expect(isFreeExhausted([snapshot(0), snapshot(null)])).toBe(false);
    expect(isFreeExhausted([snapshot(0), snapshot(1)])).toBe(false);
  });
});

describe('FreeAllowanceGuard', () => {
  test('lets an unmarked route through', async () => {
    await expect(guard(undefined, [snapshot(0)]).canActivate(context({}))).resolves.toBe(true);
  });

  test('blocks a command with 402 when every Account is exhausted', async () => {
    const error = await guard('request', [snapshot(0), snapshot(0)])
      .canActivate(context({ capability: 'database' }))
      .catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(402);
    expect((error as HttpException).getResponse()).toMatchObject({
      statusCode: 402,
      error: 'Payment Required',
    });
  });

  test('allows the command when one Account still has headroom', async () => {
    await expect(
      guard('request', [snapshot(0), snapshot(5)]).canActivate(context({ capability: 'database' })),
    ).resolves.toBe(true);
  });

  test('does not treat an unknown quota as exhaustion', async () => {
    await expect(
      guard('request', [snapshot(null)]).canActivate(context({ capability: 'database' })),
    ).resolves.toBe(true);
  });

  test('never blocks a destroy: it frees the allowance', async () => {
    await expect(
      guard('request', [snapshot(0)]).canActivate(
        context({ capability: 'database', action: 'destroy' }),
      ),
    ).resolves.toBe(true);
  });

  test('lets an unknown capability reach the handler 400', async () => {
    await expect(
      guard('request', [snapshot(0)]).canActivate(context({ capability: 'nope' })),
    ).resolves.toBe(true);
  });

  test('a fixed scope ignores the body capability', async () => {
    const error = await guard('notifications', [snapshot(0)])
      .canActivate(context({ capability: 'database' }))
      .catch((thrown: unknown) => thrown);
    expect((error as HttpException).getStatus()).toBe(402);
  });
});
