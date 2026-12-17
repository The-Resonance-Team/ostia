import { describe, expect, test } from 'bun:test';
import { HttpException, HttpStatus } from '@nestjs/common';
import { UpstashApiError, UpstashConnectionError } from './errors';
import { connectionError } from './upstash-connection.controller';

const status = (error: unknown) => (connectionError(error) as HttpException).getStatus();

describe('Upstash connection error mapping', () => {
  test('a permission rejection is a bad request naming the credentials', () => {
    const mapped = connectionError(new UpstashApiError('unauthorized', 'no key'));
    expect((mapped as HttpException).getStatus()).toBe(HttpStatus.BAD_REQUEST);
    expect(mapped.message).toContain('Upstash rejected the credentials');
  });

  test('an ambiguous failure keeps its own kind instead of a 500', () => {
    expect(status(new UpstashApiError('rate-limited', 'slow down'))).toBe(
      HttpStatus.TOO_MANY_REQUESTS,
    );
    expect(status(new UpstashApiError('timeout', 'late'))).toBe(HttpStatus.GATEWAY_TIMEOUT);
    expect(status(new UpstashApiError('upstream', 'broken'))).toBe(HttpStatus.BAD_GATEWAY);
    expect(status(new UpstashApiError('network', 'down'))).toBe(HttpStatus.BAD_GATEWAY);
  });

  test('a validation failure is a bad request', () => {
    expect(status(new UpstashConnectionError('invalid URL'))).toBe(HttpStatus.BAD_REQUEST);
  });
});
