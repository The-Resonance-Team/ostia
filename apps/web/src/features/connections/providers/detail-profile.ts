import type { ProviderName } from '@ostia/contracts';

type DetailProfile = {
  credentialHint: string;
  inventoryTitle: string;
  metadata: readonly string[];
  view?: 'usage';
};

/** Metadata keys are taken from the Inventory adapters and ordered for the detail preview. */
export const detailProfiles: Record<ProviderName, DetailProfile> = {
  cloudflare: {
    credentialHint:
      'Use a token with access to this Account and Service. Shared tokens are configured in API tokens.',
    inventoryTitle: 'Cloudflare resources',
    metadata: ['Location', 'Jurisdiction', 'Status', 'Storage class', 'Created'],
  },
  aws: {
    credentialHint:
      'Choose the AWS region and supply the access key and secret. Include the session token for temporary credentials.',
    inventoryTitle: 'AWS resources',
    metadata: ['Region', 'Resource type', 'Instance type', 'Volume type', 'Engine version'],
  },
  azure: {
    credentialHint:
      'Use a service principal with read access to the Azure subscription you enter here.',
    inventoryTitle: 'Subscription resources',
    metadata: ['Resource type', 'Location', 'Status', 'SKU'],
  },
  'google-cloud': {
    credentialHint:
      'Use the service account JSON and the Google Cloud project ID that the service account can inspect.',
    inventoryTitle: 'Project assets',
    metadata: ['Project', 'Resource type', 'Region', 'Status'],
  },
  'oracle-cloud': {
    credentialHint:
      'Use the OCI API signing credentials and region. Enter the compartment OCID for resources in a child compartment.',
    inventoryTitle: 'OCI resources',
    metadata: ['Compartment ID', 'Namespace', 'Availability domain', 'Status', 'Shape', 'Region'],
  },
  supabase: {
    credentialHint:
      'Use a Supabase access token and the project reference. Storage and Edge Functions are read for that project.',
    inventoryTitle: 'Supabase resources',
    metadata: ['Organization', 'Region', 'Status', 'Public', 'Version'],
  },
  neon: {
    credentialHint: 'Use a Neon API key scoped to the projects or organization you want to manage.',
    inventoryTitle: 'Neon projects',
    metadata: ['Organization ID', 'Region', 'Postgres version'],
  },
  turso: {
    credentialHint:
      'Use the Turso Platform API token for the organization or group whose databases you want to list.',
    inventoryTitle: 'Turso databases',
    metadata: ['Group', 'Primary region', 'Hostname'],
  },
  'mongodb-atlas': {
    credentialHint:
      'Use an Atlas public and private API key pair with read access to the target projects.',
    inventoryTitle: 'Atlas clusters',
    metadata: ['Project', 'Cluster type', 'Status', 'Paused'],
  },
  upstash: {
    credentialHint:
      'Use the account email and an Upstash Developer API key with access to this product.',
    inventoryTitle: 'Upstash resources',
    metadata: ['Region', 'Status', 'Active', 'Type', 'Dimensions', 'Similarity'],
  },
  vercel: {
    credentialHint:
      'Use a Vercel access token for the scope that contains the deployments you want to inspect.',
    inventoryTitle: 'Vercel deployments',
    metadata: ['Project ID', 'Environment', 'Status', 'Hostname'],
  },
  github: {
    credentialHint:
      'Use a GitHub token with Actions read access. Control Center lists workflows in repositories where this token has admin access.',
    inventoryTitle: 'GitHub Actions workflows',
    metadata: ['Repository', 'Status', 'Path'],
  },
  firecrawl: {
    credentialHint: 'Use the Firecrawl API key for the team whose credit usage you want to read.',
    inventoryTitle: 'Team credits',
    metadata: ['Remaining credits', 'Plan credits', 'Billing period start', 'Billing period end'],
    view: 'usage',
  },
  context7: {
    credentialHint: 'Use an API key from the Context7 teamspace you want to connect.',
    inventoryTitle: 'Context7 teamspaces',
    metadata: ['Role', 'Owner plan'],
    view: 'usage',
  },
  resend: {
    credentialHint:
      'Use a Resend API key with domain read access. Set the sender and recipient when enabling email delivery.',
    inventoryTitle: 'Resend domains',
    metadata: ['Status', 'Region', 'Sending', 'Receiving'],
  },
  'grafana-cloud': {
    credentialHint:
      'Use a Grafana Cloud Access Policy token with stacks:read and enter the organization slug.',
    inventoryTitle: 'Grafana Cloud stacks',
    metadata: ['Organization', 'Region', 'Status'],
  },
  sentry: {
    credentialHint:
      'Use a Sentry auth token with org:read for the organizations and projects you want to list.',
    inventoryTitle: 'Sentry projects',
    metadata: ['Organization', 'Platform', 'Status'],
  },
};
