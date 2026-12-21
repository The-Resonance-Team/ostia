import { describe, expect, test } from 'bun:test';
import { cell, parseCounts, providerContractSpecs, render } from './matrix.mjs';

describe('conformance matrix', () => {
  test('parses bun test counts', () => {
    expect(parseCounts(' 12 pass\n 0 fail\n')).toEqual({ pass: 12, fail: 0 });
    expect(parseCounts('boom')).toBeNull();
  });

  test('no spec is unverified, never green', () => {
    expect(cell([], () => ({ pass: 9, fail: 0 })).status).toBe('unverified');
  });

  test('a failing spec fails the cell, a missing summary fails it too', () => {
    expect(cell(['a'], () => ({ pass: 3, fail: 1 })).status).toBe('fail');
    expect(cell(['a'], () => null).status).toBe('fail');
    expect(cell(['a'], () => ({ pass: 3, fail: 0 })).status).toBe('pass');
  });

  test('renders one row per provider', () => {
    const ok = { status: 'pass', pass: 2, fail: 0 };
    const text = render([
      {
        provider: 'neon',
        contract: ok,
        module: { status: 'unverified', pass: 0, fail: 0 },
        live: { status: 'unverified' },
      },
    ]);
    expect(text).toContain('neon');
    expect(text).toContain('pass 2/2');
  });

  test('contract evidence includes replay specs and never a platform spec', () => {
    const aws = providerContractSpecs('aws').map((file) => file.split('/').pop());
    expect(aws).toContain('aws-products.integration.spec.ts');
    for (const provider of ['aws', 'github', 'neon']) {
      expect(providerContractSpecs(provider).some((f) => f.includes('/platform-'))).toBe(false);
    }
  });
});
