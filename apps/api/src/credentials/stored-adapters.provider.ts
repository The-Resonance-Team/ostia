import type { StoredCredentialAdapter } from './credentials';
import type { ProviderName } from '../providers/provider';

export const STORED_CREDENTIAL_ADAPTERS = 'STORED_CREDENTIAL_ADAPTERS';

/** Fields which form one reusable identity and scope for the same Account. */
export const accountCredentialFields: Partial<Record<ProviderName, readonly string[]>> = {
  'oracle-cloud': [
    'oracleOcid',
    'oracleUserOcid',
    'oracleFingerprint',
    'oraclePrivateKey',
    'oracleRegion',
  ],
  vercel: ['vercelToken'],
  firecrawl: ['firecrawlApiKey'],
  supabase: ['supabaseAccessToken', 'supabaseProjectRef'],
  upstash: ['upstashEmail', 'upstashApiKey'],
  aws: ['awsAccessKeyId', 'awsSecretAccessKey', 'awsRegion', 'awsSessionToken'],
  'google-cloud': ['googleCloudProjectId', 'googleCloudServiceAccountKey'],
  azure: ['azureTenantId', 'azureClientId', 'azureClientSecret', 'azureSubscriptionId'],
};

/**
 * The Credential adapters this API registers, one per Provider.
 *
 * `fields` maps each Capability to the Credential field names it needs;
 * `optionalFields` are read when present but never required (the adapter falls
 * back to a default). A field resolves from the Credentials file or from the
 * environment variable named after it (`CLOUDFLARE_API_TOKEN` for
 * `cloudflareApiToken`, `NEON_API_KEY` for `neonApiKey`).
 *
 * Every Capability a Provider declares in `PROVIDERS` has at least one field
 * here; `provider-registry.spec.ts` fails when the two drift apart.
 */
export const storedCredentialAdapters: readonly StoredCredentialAdapter[] = [
  {
    provider: 'cloudflare',
    fields: {
      notifications: ['cloudflareApiToken'],
      network: ['cloudflareApiToken'],
      database: ['cloudflareApiToken', 'cloudflareAccountId'],
      storage: ['cloudflareApiToken', 'cloudflareAccountId'],
      cache: ['cloudflareApiToken', 'cloudflareAccountId'],
      queue: ['cloudflareApiToken', 'cloudflareAccountId'],
      compute: ['cloudflareApiToken', 'cloudflareAccountId'],
      monitoring: ['cloudflareApiToken', 'cloudflareAccountId'],
      ai: ['cloudflareApiToken', 'cloudflareAccountId'],
      search: ['cloudflareApiToken', 'cloudflareAccountId'],
    },
    optionalFields: {
      network: ['cloudflareAccountId'],
      storage: ['cloudflareR2IssuerToken'],
      // The Email Worker endpoint and envelope; defaults live in the adapter.
      notifications: ['cloudflareEmailEndpoint', 'cloudflareFrom', 'cloudflareTo'],
    },
  },
  {
    provider: 'oracle-cloud',
    fields: {
      notifications: [
        'oracleOcid',
        'oracleUserOcid',
        'oracleFingerprint',
        'oraclePrivateKey',
        'oracleRegion',
        'oracleOnsTopicId',
      ],
      network: [
        'oracleOcid',
        'oracleUserOcid',
        'oracleFingerprint',
        'oraclePrivateKey',
        'oracleRegion',
      ],
      database: [
        'oracleOcid',
        'oracleUserOcid',
        'oracleFingerprint',
        'oraclePrivateKey',
        'oracleRegion',
      ],
      storage: [
        'oracleOcid',
        'oracleUserOcid',
        'oracleFingerprint',
        'oraclePrivateKey',
        'oracleRegion',
      ],
      compute: [
        'oracleOcid',
        'oracleUserOcid',
        'oracleFingerprint',
        'oraclePrivateKey',
        'oracleRegion',
      ],
      monitoring: [
        'oracleOcid',
        'oracleUserOcid',
        'oracleFingerprint',
        'oraclePrivateKey',
        'oracleRegion',
      ],
    },
    optionalFields: {
      // Resources usually live in a child compartment, not the tenancy root;
      // without it every list is scoped to the tenancy (the root compartment).
      notifications: ['oracleCompartmentId'],
      network: ['oracleCompartmentId'],
      database: ['oracleCompartmentId'],
      // The Vault backup of the Credentials file (settings/credentials-vault.ts):
      // its management endpoint plus the vault, key and secret ids.
      storage: [
        'oracleCompartmentId',
        'oracleVaultManagementEndpoint',
        'oracleVaultId',
        'oracleVaultKeyId',
        'oracleVaultSecretId',
      ],
      compute: ['oracleCompartmentId'],
      monitoring: ['oracleCompartmentId'],
    },
  },
  {
    provider: 'vercel',
    fields: {
      notifications: ['vercelToken'],
      compute: ['vercelToken'],
      monitoring: ['vercelToken'],
    },
  },
  {
    provider: 'firecrawl',
    fields: {
      search: ['firecrawlApiKey'],
      ai: ['firecrawlApiKey'],
    },
  },
  {
    provider: 'context7',
    fields: {
      ai: ['context7ApiKey'],
    },
  },
  {
    provider: 'neon',
    fields: {
      database: ['neonApiKey'],
    },
  },
  {
    provider: 'supabase',
    fields: {
      database: ['supabaseAccessToken', 'supabaseProjectRef'],
      storage: ['supabaseAccessToken', 'supabaseProjectRef'],
      compute: ['supabaseAccessToken', 'supabaseProjectRef'],
    },
    optionalFields: { storage: ['supabaseStorageServiceKey'] },
  },
  {
    provider: 'turso',
    fields: {
      database: ['tursoApiToken'],
    },
  },
  {
    provider: 'upstash',
    fields: {
      cache: ['upstashEmail', 'upstashApiKey'],
      queue: ['upstashEmail', 'upstashApiKey'],
      search: ['upstashEmail', 'upstashApiKey'],
    },
  },
  {
    provider: 'resend',
    fields: {
      notifications: ['resendApiKey'],
    },
    optionalFields: {
      // The email envelope and default subject; the adapter requires from/to
      // and falls back to a fixed subject.
      notifications: ['resendFrom', 'resendTo', 'resendSubject'],
    },
  },
  {
    provider: 'aws',
    fields: {
      compute: ['awsAccessKeyId', 'awsSecretAccessKey', 'awsRegion'],
      storage: ['awsAccessKeyId', 'awsSecretAccessKey', 'awsRegion'],
      database: ['awsAccessKeyId', 'awsSecretAccessKey', 'awsRegion'],
    },
    optionalFields: {
      compute: ['awsSessionToken'],
      storage: ['awsSessionToken'],
      database: ['awsSessionToken'],
    },
  },
  {
    provider: 'google-cloud',
    fields: {
      compute: ['googleCloudProjectId', 'googleCloudServiceAccountKey'],
      storage: ['googleCloudProjectId', 'googleCloudServiceAccountKey'],
      database: ['googleCloudProjectId', 'googleCloudServiceAccountKey'],
      queue: ['googleCloudProjectId', 'googleCloudServiceAccountKey'],
      ai: ['googleCloudProjectId', 'googleCloudServiceAccountKey'],
      monitoring: ['googleCloudProjectId', 'googleCloudServiceAccountKey'],
    },
  },
  {
    provider: 'azure',
    fields: {
      compute: ['azureTenantId', 'azureClientId', 'azureClientSecret', 'azureSubscriptionId'],
      ai: ['azureTenantId', 'azureClientId', 'azureClientSecret', 'azureSubscriptionId'],
    },
  },
  {
    provider: 'github',
    fields: {
      compute: ['githubToken'],
    },
  },
  {
    provider: 'grafana-cloud',
    fields: {
      monitoring: ['grafanaCloudApiToken', 'grafanaCloudStackId'],
    },
  },
  {
    provider: 'mongodb-atlas',
    fields: {
      database: ['mongodbAtlasPublicKey', 'mongodbAtlasPrivateKey'],
    },
  },
  {
    provider: 'sentry',
    fields: {
      monitoring: ['sentryAuthToken'],
    },
  },
];
