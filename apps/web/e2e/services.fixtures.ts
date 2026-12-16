import type {
  AdapterSurface,
  Capability,
  ControlSettings,
  CredentialVerificationHistory,
  FlowCatalog,
  ProviderName,
} from '@ostia/contracts';

const CAPABILITIES: Capability[] = [
  'notifications',
  'network',
  'database',
  'storage',
  'cache',
  'queue',
  'compute',
  'monitoring',
  'ai',
  'search',
];

function surface(
  provider: ProviderName,
  capability: Capability,
  account: string,
  configured: boolean,
  extra: Partial<AdapterSurface> = {},
): AdapterSurface {
  return {
    provider,
    capability,
    account,
    configured,
    inventory: 'remote',
    act: false,
    provisionKinds: [],
    ...extra,
  };
}

/** Cloudflare serves every capability, Supabase three, Upstash three. */
const CONFIGURED = new Set<Capability>(['notifications', 'storage', 'compute', 'search', 'ai']);

export const surfaces: AdapterSurface[] = [
  ...CAPABILITIES.map((capability) =>
    surface('cloudflare', capability, 'default', CONFIGURED.has(capability), {
      act: capability === 'notifications',
      provisionKinds:
        capability === 'storage' ? [{ kind: 'r2-bucket', inventoryKind: 'bucket' }] : [],
    }),
  ),
  ...CAPABILITIES.map((capability) =>
    surface('cloudflare', capability, 'personal', capability === 'storage'),
  ),
  surface('supabase', 'database', 'default', true),
  surface('supabase', 'storage', 'default', true),
  surface('supabase', 'compute', 'default', false),
  surface('upstash', 'cache', 'default', false),
  surface('upstash', 'queue', 'default', true),
  surface('upstash', 'search', 'default', false),
];

const field = (
  provider: ProviderName,
  account: string,
  capability: Capability,
  name: string,
  configured: boolean,
) => ({
  provider,
  account,
  capability,
  field: name,
  configured,
  required: true,
  source: configured ? ('file' as const) : ('missing' as const),
});

export const settings: ControlSettings = {
  dataDir: '/tmp/control',
  quotaWindow: { startedAt: '2026-12-01T00:00:00.000Z', resetsAt: '2027-01-01T00:00:00.000Z' },
  quotas: {},
  quotaCacheTtlMs: 0,
  apiUrl: null,
  proxyStatusUrl: 'http://127.0.0.1:4000/metrics',
  credentials: {
    path: '/tmp/control/credentials.json',
    present: true,
    accounts: [
      { provider: 'cloudflare', account: 'default', note: null, email: 'ops@example.com' },
      { provider: 'cloudflare', account: 'personal', note: null, email: null },
      { provider: 'supabase', account: 'default', note: null, email: null },
      { provider: 'upstash', account: 'default', note: null, email: null },
    ],
    fields: [
      field('cloudflare', 'default', 'storage', 'cloudflareApiToken', true),
      field('cloudflare', 'default', 'storage', 'cloudflareAccountId', true),
      field('cloudflare', 'default', 'compute', 'cloudflareApiToken', true),
      field('cloudflare', 'default', 'compute', 'cloudflareAccountId', true),
      field('cloudflare', 'default', 'database', 'cloudflareApiToken', false),
      field('cloudflare', 'personal', 'storage', 'cloudflareApiToken', true),
      field('supabase', 'default', 'database', 'supabaseAccessToken', true),
      field('supabase', 'default', 'storage', 'supabaseAccessToken', true),
      field('upstash', 'default', 'queue', 'upstashApiKey', true),
    ],
  },
};

const verification = (
  provider: ProviderName,
  account: string,
  capability: Capability,
  state: CredentialVerificationHistory['history'][number]['state'],
  message: string,
): CredentialVerificationHistory => ({
  provider,
  account,
  capability,
  history: [
    {
      id: `${provider}-${account}-${capability}`,
      current: true,
      state,
      checkedAt: '2026-12-15T08:00:00.000Z',
      message,
    },
  ],
});

export const verifications: CredentialVerificationHistory[] = [
  verification(
    'cloudflare',
    'default',
    'storage',
    'rejected',
    'The provider rejected the credential or its permissions.',
  ),
  verification(
    'cloudflare',
    'default',
    'compute',
    'verified',
    'The provider accepted the read-only inventory request.',
  ),
  verification(
    'cloudflare',
    'personal',
    'storage',
    'verified',
    'The provider accepted the read-only inventory request.',
  ),
  verification(
    'cloudflare',
    'default',
    'ai',
    'rejected',
    'The provider rejected the credential or its permissions.',
  ),
  verification(
    'supabase',
    'default',
    'storage',
    'unavailable',
    'The provider check could not complete.',
  ),
];

export const catalog: FlowCatalog = {
  revision: 2,
  flows: [
    {
      id: 'cloudflare.r2.single-native',
      label: 'Cloudflare R2 · Native',
      status: 'enabled',
      provider: 'cloudflare',
      capability: 'storage',
      service: 'r2',
      mode: 'single-account',
      issuer: 'provider',
      credential: 'direct',
      input: ['account', 'bucket'],
      permissions: ['read-objects', 'provider-object-read-write'],
      paths: {},
    },
    {
      id: 'cloudflare.d1.single-control',
      label: 'Cloudflare D1 · Control',
      status: 'disabled',
      reason: 'Flow needs a verified issuance and operation contract.',
      provider: 'cloudflare',
      capability: 'database',
      service: 'd1',
      mode: 'single-account',
      issuer: 'control',
      credential: 'direct',
      input: ['account'],
      permissions: [],
      paths: {},
    },
    {
      id: 'upstash.qstash.balanced-control',
      label: 'Upstash QStash · Balanced',
      status: 'enabled',
      provider: 'upstash',
      capability: 'queue',
      service: 'qstash',
      mode: 'balanced',
      issuer: 'control',
      credential: 'direct',
      input: ['accountScope'],
      permissions: ['publish'],
      paths: {},
    },
    {
      id: 'supabase.storage.single-control',
      label: 'Supabase Storage · Control',
      status: 'enabled',
      provider: 'supabase',
      capability: 'storage',
      service: 'storage',
      mode: 'single-account',
      issuer: 'control',
      credential: 'direct',
      input: ['account', 'bucket'],
      permissions: ['storage-read'],
      paths: {},
    },
  ],
};
