import { describe, expect, test } from 'bun:test';
import { analyticsTarget, quotasTarget } from './redirect-target';

describe('analyticsTarget', () => {
  test('a bare /analytics opens the default Quotas page', () => {
    expect(analyticsTarget(new URLSearchParams())).toBe('/analytics/quotas');
  });

  test('quota filters stay on Quotas', () => {
    expect(
      analyticsTarget(new URLSearchParams('capability=notifications&provider=cloudflare')),
    ).toBe('/analytics/quotas?capability=notifications&provider=cloudflare');
  });

  test('history-only query opens History with the query intact', () => {
    expect(analyticsTarget(new URLSearchParams('range=30d&sort=headroom&dir=asc'))).toBe(
      '/analytics/history?range=30d&sort=headroom&dir=asc',
    );
  });
});

describe('quotasTarget', () => {
  test('keeps the old query when Quotas moves under Analytics', () => {
    expect(quotasTarget(new URLSearchParams('capability=search&account=work'))).toBe(
      '/analytics/quotas?capability=search&account=work',
    );
    expect(quotasTarget(new URLSearchParams())).toBe('/analytics/quotas');
  });
});
