import type { Capability, ProviderName } from '@ostia/contracts';

type Product = { name: string; aliases?: string; url?: string };

export const providerConsoles: Record<ProviderName, string> = {
  cloudflare: 'https://dash.cloudflare.com/',
  'oracle-cloud': 'https://cloud.oracle.com/',
  vercel: 'https://vercel.com/dashboard',
  firecrawl: 'https://www.firecrawl.dev/app',
  context7: 'https://context7.com/dashboard',
  neon: 'https://console.neon.tech/',
  supabase: 'https://supabase.com/dashboard',
  turso: 'https://app.turso.tech/',
  upstash: 'https://console.upstash.com/',
  resend: 'https://resend.com/overview',
  aws: 'https://console.aws.amazon.com/',
  'google-cloud': 'https://console.cloud.google.com/',
  azure: 'https://portal.azure.com/',
  github: 'https://github.com/dashboard',
  'grafana-cloud': 'https://grafana.com/orgs',
  'mongodb-atlas': 'https://cloud.mongodb.com/',
  sentry: 'https://sentry.io/',
};

const products: Record<ProviderName, Partial<Record<Capability, Product>>> = {
  cloudflare: {
    notifications: {
      name: 'Email Routing',
      url: 'https://developers.cloudflare.com/email-routing/',
    },
    network: { name: 'DNS & CDN', url: 'https://developers.cloudflare.com/dns/' },
    database: { name: 'D1', url: 'https://developers.cloudflare.com/d1/' },
    storage: {
      name: 'R2',
      aliases: 'S3 object storage buckets',
      url: 'https://developers.cloudflare.com/r2/',
    },
    cache: { name: 'Workers KV', url: 'https://developers.cloudflare.com/kv/' },
    queue: { name: 'Queues', url: 'https://developers.cloudflare.com/queues/' },
    compute: { name: 'Workers', url: 'https://developers.cloudflare.com/workers/' },
    monitoring: { name: 'Workers Logs' },
    ai: { name: 'Workers AI', url: 'https://developers.cloudflare.com/workers-ai/' },
    search: { name: 'Vectorize', url: 'https://developers.cloudflare.com/vectorize/' },
  },
  'oracle-cloud': {
    notifications: { name: 'OCI Notifications', aliases: 'ONS' },
    network: {
      name: 'Virtual Cloud Network',
      aliases: 'VCN Load Balancer Network Load Balancer Bastion IPSec',
    },
    database: { name: 'OCI Database', aliases: 'Autonomous Database ADB MySQL NoSQL' },
    storage: { name: 'OCI Object & Block Storage', aliases: 'Object Storage bucket volume backup' },
    compute: { name: 'OCI Compute', aliases: 'instance A1 VM' },
    monitoring: { name: 'OCI Monitoring', aliases: 'alarms logs dashboards APM billing costs' },
  },
  vercel: {
    notifications: { name: 'Vercel Notifications' },
    compute: {
      name: 'Vercel Deployments',
      aliases: 'project functions',
      url: 'https://vercel.com/docs/deployments',
    },
    monitoring: { name: 'Vercel Observability', url: 'https://vercel.com/docs/observability' },
  },
  firecrawl: {
    search: { name: 'Firecrawl Search' },
    ai: { name: 'Firecrawl Agent', aliases: 'extract' },
  },
  context7: { ai: { name: 'Context7 Documentation', aliases: 'library docs teamspace' } },
  neon: { database: { name: 'Neon Postgres', aliases: 'project branch postgres' } },
  supabase: {
    database: { name: 'Supabase Postgres', url: 'https://supabase.com/docs/guides/database' },
    storage: { name: 'Supabase Storage', url: 'https://supabase.com/docs/guides/storage' },
    compute: { name: 'Supabase Edge Functions', url: 'https://supabase.com/docs/guides/functions' },
  },
  turso: { database: { name: 'Turso Database', aliases: 'libsql sqlite' } },
  upstash: {
    cache: { name: 'Upstash Redis' },
    queue: { name: 'QStash' },
    search: { name: 'Upstash Vector' },
  },
  resend: { notifications: { name: 'Resend Email' } },
  aws: {
    compute: { name: 'EC2 & Lambda' },
    storage: { name: 'S3 & EBS' },
    database: { name: 'RDS & DynamoDB' },
  },
  'google-cloud': {
    compute: { name: 'Compute Engine & Cloud Run' },
    storage: { name: 'Google Cloud Storage', aliases: 'GCS' },
    database: { name: 'Cloud SQL & Firestore' },
    queue: { name: 'Pub/Sub' },
    ai: { name: 'Vertex AI' },
    monitoring: { name: 'Google Cloud Monitoring' },
  },
  azure: { compute: { name: 'App Service & Functions' }, ai: { name: 'Azure OpenAI' } },
  github: { compute: { name: 'GitHub Actions', url: 'https://docs.github.com/actions' } },
  'grafana-cloud': { monitoring: { name: 'Grafana Cloud Stacks' } },
  'mongodb-atlas': { database: { name: 'Atlas Clusters' } },
  sentry: { monitoring: { name: 'Sentry Projects' } },
};

export function serviceProduct(provider: ProviderName, capability: Capability) {
  const product = products[provider][capability];
  return {
    name: product?.name ?? capability,
    aliases: product?.aliases ?? '',
    url: product?.url ?? providerConsoles[provider],
    /** False when url falls back to the provider console, which pages already link. */
    ownUrl: Boolean(product?.url),
  };
}
