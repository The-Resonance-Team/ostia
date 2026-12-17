import { describe, expect, test } from 'bun:test';
import type { McpServiceDirectory } from '@ostia/contracts';
import { consentPage, serviceGrants } from '../src/remote/consent';

const directory: McpServiceDirectory[] = [
  {
    provider: 'cloudflare',
    capability: 'storage',
    accounts: [
      { id: 'id-one', label: 'personal' },
      { id: 'id-two', label: 'team' },
    ],
  },
  {
    provider: 'firecrawl',
    capability: 'search',
    accounts: [{ id: 'id-three', label: 'main' }],
  },
];

const form = (entries: Record<string, string[]>) => ({
  getAll: (name: string) => entries[name] ?? [],
});

describe('serviceGrants', () => {
  test('records the selected stable Account IDs per service', () => {
    expect(serviceGrants(form({ 'cloudflare:storage': ['id-two'] }), directory)).toEqual([
      {
        provider: 'cloudflare',
        capability: 'storage',
        fullAccounts: false,
        accountIds: ['id-two'],
      },
    ]);
  });

  test('Full accounts is recorded alone, even when accounts were also checked', () => {
    expect(
      serviceGrants(form({ 'cloudflare:storage': ['*', 'id-one', 'id-two'] }), directory),
    ).toEqual([
      { provider: 'cloudflare', capability: 'storage', fullAccounts: true, accountIds: [] },
    ]);
  });

  test('each selected service is its own provider and capability scope', () => {
    expect(
      serviceGrants(
        form({ 'cloudflare:storage': ['id-one'], 'firecrawl:search': ['id-three'] }),
        directory,
      ),
    ).toEqual([
      {
        provider: 'cloudflare',
        capability: 'storage',
        fullAccounts: false,
        accountIds: ['id-one'],
      },
      {
        provider: 'firecrawl',
        capability: 'search',
        fullAccounts: false,
        accountIds: ['id-three'],
      },
    ]);
  });

  test('an unchecked service or an unknown account is not granted', () => {
    expect(serviceGrants(form({ 'cloudflare:storage': ['unknown'] }), directory)).toEqual([]);
    expect(serviceGrants(form({}), directory)).toEqual([]);
  });
});

describe('consentPage', () => {
  test('offers the access levels and the directory accounts, escaped', () => {
    const page = consentPage(
      'nonce',
      'handle-1',
      { clientName: '<img src=x onerror=alert(1)>', redirectHost: 'client.example' },
      [
        {
          provider: 'cloudflare',
          capability: 'storage',
          accounts: [{ id: 'id-one', label: '<b>personal</b>' }],
        },
      ],
    );
    expect(page).toContain('value="read"');
    expect(page).toContain('value="write"');
    expect(page).toContain('value="full"');
    expect(page).toContain('Full accounts');
    expect(page).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(page).not.toContain('<img src=x');
    expect(page).toContain('&lt;b&gt;personal&lt;/b&gt;');
    expect(page).not.toContain('<b>personal</b>');
    expect(page).toContain('value="handle-1"');
  });
});
