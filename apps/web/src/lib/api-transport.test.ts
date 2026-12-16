import { describe, expect, test } from 'bun:test';
import { ControlApiError } from './control-api';
import { apiFailure, failureTitles } from './api-transport';

describe('apiFailure', () => {
  test('a network failure is offline and retryable', () => {
    const failure = apiFailure(new ControlApiError('Cannot reach the control center API'));
    expect(failure).toMatchObject({ kind: 'offline', retryable: true });
    expect(failure.status).toBeUndefined();
  });

  const cases = [
    [401, 'unauthorized', false],
    [403, 'forbidden', false],
    [404, 'not-found', false],
    [400, 'validation', false],
    [503, 'unavailable', true],
    [500, 'server', true],
  ] as const;
  for (const [status, kind, retryable] of cases) {
    test(`${status} maps to ${kind}`, () => {
      const failure = apiFailure(new ControlApiError('failed', status));
      expect(failure.kind).toBe(kind);
      expect(failure.status).toBe(status);
      expect(failure.retryable).toBe(retryable);
    });
  }

  test('every kind has a title', () => {
    for (const title of Object.values(failureTitles)) expect(title).not.toBe('');
  });
});
