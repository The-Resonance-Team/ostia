import { describe, expect, test } from 'bun:test';
import { defineProvider } from './provider-registration';
import { providerStatus } from './provider-state';

const cloudflare = defineProvider({ name: 'cloudflare' });
const facts = (overrides: Partial<Parameters<typeof providerStatus>[1]> = {}) => ({
  configured: false,
  rejected: false,
  readyCapabilities: [],
  ...overrides,
});

describe('providerStatus', () => {
  test('a Provider this deployment does not serve is unsupported', () => {
    const registration = defineProvider({ name: 'cloudflare', supported: false });
    expect(providerStatus(registration, facts({ configured: true }))).toEqual({
      state: 'unsupported',
      detail: 'Not supported by this deployment',
    });
  });

  test('rejected Credentials are unauthorized, even when stored', () => {
    expect(providerStatus(cloudflare, facts({ configured: true, rejected: true }))).toEqual({
      state: 'unauthorized',
      detail: 'The Provider rejected the stored credentials',
    });
  });

  test('every declared Capability ready is configured', () => {
    const ready = [...cloudflare.capabilities];
    expect(
      providerStatus(cloudflare, facts({ configured: true, readyCapabilities: ready })),
    ).toEqual({ state: 'configured', detail: 'Every declared Capability is ready' });
  });

  test('some declared Capabilities ready is partial', () => {
    const status = providerStatus(
      cloudflare,
      facts({ configured: true, readyCapabilities: [cloudflare.capabilities[0]] }),
    );
    expect(status.state).toBe('partial');
    expect(status.detail).toBe(`1 of ${cloudflare.capabilities.length} Capabilities ready`);
  });

  test('Credentials without a live adapter are config-only', () => {
    expect(providerStatus(cloudflare, facts({ configured: true }))).toEqual({
      state: 'config-only',
      detail: 'Credentials stored; no live adapter registered yet',
    });
  });

  test('a configuration-mode Provider without Credentials is config-only', () => {
    expect(providerStatus(cloudflare, facts())).toEqual({
      state: 'config-only',
      detail: 'Configuration only: no live adapter registered',
    });
  });

  test('a live Provider with nothing configured is empty', () => {
    const live = defineProvider({ name: 'cloudflare', mode: 'live' });
    expect(providerStatus(live, facts())).toEqual({
      state: 'empty',
      detail: 'No Account configured',
    });
  });
});
