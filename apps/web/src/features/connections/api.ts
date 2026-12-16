import type {
  CredentialField,
  CredentialVerification,
  InventoryQuery,
  AccountSummary,
  OracleAccountDefaults,
  OracleAccountUpdate,
  OracleScope,
  OracleScopeDiscovery,
  OracleSigningKey,
  OracleTopic,
  NotifyResult,
  RoutingPreview,
  ServiceCredentialUpdate,
} from '@ostia/contracts';
import { request } from '@/lib/control-api';

const oracleConnectionPath = '/settings/oracle-cloud-connection';

export function connectOracleAccount(input: OracleAccountDefaults & { account: string }) {
  return request<AccountSummary>(oracleConnectionPath, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function fetchOracleDefaults(account: string, signal?: AbortSignal) {
  const { defaults } = await request<{ defaults: OracleScope | null }>(
    `${oracleConnectionPath}?${new URLSearchParams({ account })}`,
    { signal },
  );
  return defaults;
}

export function updateOracleDefaults(input: OracleAccountUpdate) {
  return request<void>(oracleConnectionPath, { method: 'PUT', body: JSON.stringify(input) });
}

export function discoverOracleScope(key: OracleSigningKey) {
  return request<OracleScopeDiscovery>(`${oracleConnectionPath}/discover`, {
    method: 'POST',
    body: JSON.stringify(key),
  });
}

export function listOracleTopics(input: {
  account: string;
  oracleRegion?: string;
  oracleCompartmentId?: string;
}) {
  return request<OracleTopic[]>(`${oracleConnectionPath}/topics`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function publishOracleNotification(account: string, oracleTopicId: string, message: string) {
  return request<NotifyResult>('/notify', {
    method: 'POST',
    body: JSON.stringify({ provider: 'oracle-cloud', account, oracleTopicId, message }),
  });
}

export function fetchOraclePublishPreview(account: string, signal: AbortSignal) {
  const scope = new URLSearchParams({
    provider: 'oracle-cloud',
    account,
    capability: 'notifications',
    operation: 'notify',
  });
  return request<RoutingPreview>(`/routing-preview?${scope}`, { signal });
}

export function saveServiceCredentials(update: ServiceCredentialUpdate) {
  return request<CredentialField[]>('/settings/service-credentials', {
    method: 'PUT',
    body: JSON.stringify(update),
  });
}

export function recordCredentialVerification(
  scope: Required<InventoryQuery>,
  signal?: AbortSignal,
) {
  return request<CredentialVerification>('/credentials-check', {
    method: 'POST',
    body: JSON.stringify(scope),
    signal,
  });
}

export function verifyProviderAccess(provider: InventoryQuery['provider']) {
  return request<(Required<InventoryQuery> & CredentialVerification)[]>(
    '/credential-verifications',
    {
      method: 'POST',
      body: JSON.stringify({ provider }),
    },
  );
}

export function shareAccountCredentials(scope: Required<InventoryQuery>) {
  return request<void>('/settings/service-credentials/share', {
    method: 'POST',
    body: JSON.stringify(scope),
  });
}
