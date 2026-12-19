import type { Capability } from './capability';
import type { ProviderName } from './provider';

/** One registered Provider: its name and the Capabilities it really serves. */
export type ProviderEntry = {
  readonly name: ProviderName;
  readonly capabilities: readonly Capability[];
};

/**
 * The Provider registry as data (ADR 0008): every platform and the
 * Capabilities its free products genuinely offer.
 *
 * Adding a platform means adding an entry here and its adapters - not new
 * core code. The list is deliberately conservative: a Capability appears only
 * when the platform's free tier really serves it.
 */
export const PROVIDERS: readonly ProviderEntry[] = [
  {
    // DNS/CDN (network), Workers (compute), R2 (storage), KV (cache), Queues,
    // D1 (database), Vectorize (search), Workers AI, logs (monitoring) and
    // Email Routing (notifications).
    name: 'cloudflare',
    capabilities: [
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
    ],
  },
  {
    // Temporarily withdrawn from the composition root but kept in the catalog
    // so its modules, adapters and tests can be re-enabled
    // (docs/architecture/module-boundaries.md).
    // VCN + load balancer (network), ADB/MySQL/NoSQL (database), block volume
    // and Object Storage (storage), A1 and micro instances (compute),
    // Notifications (notifications) and Monitoring.
    name: 'oracle-cloud',
    capabilities: ['notifications', 'network', 'database', 'storage', 'compute', 'monitoring'],
  },
  {
    // Deployments and functions (compute), Email Routing's destination
    // forwarding (notifications) and Observability (monitoring).
    name: 'vercel',
    capabilities: ['notifications', 'compute', 'monitoring'],
  },
  {
    // Web search and scraping (search) and the agent/extract endpoints (ai).
    name: 'firecrawl',
    capabilities: ['search', 'ai'],
  },
  {
    // Up-to-date library documentation for agents and code generation.
    name: 'context7',
    capabilities: ['ai'],
  },
  { name: 'neon', capabilities: ['database'] },
  {
    // Postgres (database), file storage (storage) and edge functions (compute).
    name: 'supabase',
    capabilities: ['database', 'storage', 'compute'],
  },
  { name: 'turso', capabilities: ['database'] },
  {
    // Redis (cache), QStash (queue) and Vector (search).
    name: 'upstash',
    capabilities: ['cache', 'queue', 'search'],
  },
  { name: 'resend', capabilities: ['notifications'] },
  {
    // EC2/Lambda (compute), S3/EBS (storage) and RDS/DynamoDB (database).
    name: 'aws',
    capabilities: ['compute', 'storage', 'database'],
  },
  {
    // Compute Engine/Cloud Run (compute), GCS (storage), Cloud SQL/Firestore
    // (database), Pub/Sub (queue), Vertex AI (ai) and Cloud Monitoring.
    name: 'google-cloud',
    capabilities: ['compute', 'storage', 'database', 'queue', 'ai', 'monitoring'],
  },
  {
    // App Service/Functions (compute) and Azure OpenAI/AI services (ai).
    name: 'azure',
    capabilities: ['compute', 'ai'],
  },
  {
    // Actions minutes and self-hosted runners are where GitHub itself
    // computes; repos, packages and Pages are not free compute.
    name: 'github',
    capabilities: ['compute'],
  },
  { name: 'grafana-cloud', capabilities: ['monitoring'] },
  { name: 'mongodb-atlas', capabilities: ['database'] },
  { name: 'sentry', capabilities: ['monitoring'] },
];
