import type { Capability, ProviderName } from '@ostia/contracts';

type Action = 'read' | 'write' | 'delete';

const acts: Partial<Record<`${ProviderName}:${Capability}`, Readonly<Record<string, Action>>>> = {
  'firecrawl:search': { default: 'read' },
  'context7:ai': { default: 'read' },
  'cloudflare:ai': { default: 'write' },
  'cloudflare:notifications': { default: 'write' },
  'oracle-cloud:notifications': { default: 'write' },
  'resend:notifications': { default: 'write' },
  'cloudflare:cache': { default: 'write', get: 'read', put: 'write', delete: 'delete' },
  'upstash:cache': { get: 'read', set: 'write', delete: 'delete' },
};

export function actPermission(
  provider: ProviderName,
  capability: Capability,
  input: Readonly<Record<string, unknown>>,
) {
  const action = input.action ?? 'default';
  const policy = acts[`${provider}:${capability}`];
  if (policy && typeof action === 'string' && Object.hasOwn(policy, action)) return policy[action];
}
