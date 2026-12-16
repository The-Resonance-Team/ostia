import { describe, expect, test } from 'bun:test';
import type { ArgumentsHost } from '@nestjs/common';
import { CloudflareApiError } from '../connection/http';
import { CloudflareErrorFilter } from './cloudflare-error.filter';
import { R2PathDisabledError } from './r2-catalog';

function answer(error: CloudflareApiError | R2PathDisabledError) {
  const response = {
    statusCode: 0,
    body: undefined as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(body: unknown) {
      this.body = body;
    },
  };
  const host = {
    switchToHttp: () => ({ getResponse: () => response }),
  } as unknown as ArgumentsHost;
  new CloudflareErrorFilter().catch(error, host);
  return response;
}

describe('Cloudflare product error filter', () => {
  test('a catalog-disabled path is a conflict with its reason', () => {
    const response = answer(
      new R2PathDisabledError('This provisioning path needs measured R2 allowance.'),
    );
    expect(response.statusCode).toBe(409);
    expect(response.body).toMatchObject({
      statusCode: 409,
      message: 'This provisioning path needs measured R2 allowance.',
    });
  });

  test('an explicit rejection stays a permission answer', () => {
    expect(answer(new CloudflareApiError('unauthorized', 'no token')).statusCode).toBe(401);
    expect(answer(new CloudflareApiError('forbidden', 'no permission')).statusCode).toBe(403);
  });

  test('an ambiguous failure is never a permission answer', () => {
    expect(answer(new CloudflareApiError('rate-limited', 'slow down')).statusCode).toBe(429);
    expect(answer(new CloudflareApiError('timeout', 'too slow')).statusCode).toBe(504);
    expect(answer(new CloudflareApiError('network', 'offline')).statusCode).toBe(504);
    expect(answer(new CloudflareApiError('upstream', 'boom')).statusCode).toBe(502);
    expect(answer(new CloudflareApiError('malformed', 'bad body')).statusCode).toBe(502);
  });
});
