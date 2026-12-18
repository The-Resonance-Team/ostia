export const CONTROL_API_URL = process.env.NEXT_PUBLIC_CONTROL_API_URL ?? 'http://127.0.0.1:3001';

import type {
  AdapterSurface,
  CloudflareActionRequest,
  CloudflareActionResult,
  CloudflareInventoryQuery,
  CloudflareInventoryResponse,
  CloudflareProductCatalog,
  CloudflareProductId,
  CloudflareProductInventory,
  CloudflareProductPageQuery,
  CloudflareResourceDetail,
  ControlChange,
  CredentialVerification,
  InventoryQuery,
  InventoryReport,
  QuotaObservation,
  RoutingReadiness,
  SystemDiagnostics,
  AccountDeletionState,
  AccountExportSummary,
  AccountSummary,
  BetaInvite,
  BetaInviteCreated,
  BetaStatus,
  Capability,
  ControlSettings,
  CredentialVerificationHistory,
  CredentialField,
  CredentialSource,
  PinState,
  ProviderInventoryEntry as Provider,
  QuotaReport,
  R2AccessKeyIssued,
  R2AccessKeyRequest,
  R2AccessKeySummary,
  R2BucketPolicy,
  R2BucketRun,
  R2BucketRunLaunch,
  R2BucketRunRequest,
  R2Jurisdiction,
  R2KeyRotationRequest,
  RoutingDecision,
  OracleCloudConnectionReport,
  UpstashBandwidthReport,
  UpstashInventoryReport,
  AtlasConnectionReport,
  AtlasInventoryReport,
  AtlasVerification,
  AwsConnectionReport,
  AwsInventoryReport,
  AwsScope,
  AwsVerification,
  AzureConnectionReport,
  AzureInventoryReport,
  AzureScope,
  AzureVerification,
  GoogleCloudConnectionReport,
  GoogleCloudInventoryReport,
  GoogleCloudScope,
  GoogleCloudVerification,
  NeonConnectionReport,
  NeonInventoryReport,
  NeonVerification,
  SupabaseActionResult,
  SupabaseActionRequest,
  SupabaseConnectionReport,
  SupabaseInventoryReport,
  SupabaseVerification,
  TursoConnectionReport,
  TursoInventoryReport,
  TursoVerification,
  GithubConnectionReport,
  GithubInventoryReport,
  GithubScope,
  GithubVerification,
  GrafanaCloudConnectionReport,
  GrafanaCloudInventoryReport,
  GrafanaCloudScope,
  GrafanaCloudVerification,
  SentryConnectionReport,
  SentryInventoryReport,
  SentryScope,
  SentryVerification,
  VercelConnectionReport,
  VercelInventoryReport,
  VercelScope,
  VercelVerification,
} from '@ostia/contracts';
export { CAPABILITIES } from '@ostia/contracts';
export type {
  AccountSummary,
  Capability,
  ControlSettings,
  CredentialField,
  CredentialSource,
  PinState,
  Provider,
  QuotaReport,
  RoutingDecision,
};

export class ControlApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'ControlApiError';
  }
}

export async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${CONTROL_API_URL}${path}`, {
      cache: 'no-store',
      ...init,
      headers: {
        ...(init.body ? { 'content-type': 'application/json' } : {}),
        ...init.headers,
      },
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw error;
    throw new ControlApiError(`Cannot reach the control center API at ${CONTROL_API_URL}`);
  }

  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const message =
      typeof body === 'object' && body !== null && 'message' in body
        ? String((body as { message: unknown }).message)
        : `${init.method ?? 'GET'} ${path} → ${response.status}`;
    throw new ControlApiError(message, response.status);
  }
  return body as T;
}

/** `GET /providers`: the Provider inventory, without secret material. */
export function fetchProviders(signal?: AbortSignal): Promise<Provider[]> {
  return request<Provider[]>('/providers', { signal });
}

/** `GET /quotas`: headroom per Provider and Capability. */
export function fetchQuotas(capability?: Capability, signal?: AbortSignal): Promise<QuotaReport[]> {
  const query = capability ? `?capability=${capability}` : '';
  return request<QuotaReport[]>(`/quotas${query}`, { signal });
}

/** `GET /decisions`: the routing decision log, most recent first. */
export function fetchDecisions(limit?: number, signal?: AbortSignal): Promise<RoutingDecision[]> {
  const query = limit === undefined ? '' : `?limit=${limit}`;
  return request<RoutingDecision[]>(`/decisions${query}`, { signal });
}

/** `GET /pin`: the Provider every routed request is pinned to. */
export function fetchPin(signal?: AbortSignal): Promise<PinState> {
  return request<PinState>('/pin', { signal });
}

/** `GET /settings`: runtime configuration and Credential field state. */
export function fetchCredentialVerifications(signal?: AbortSignal) {
  return request<CredentialVerificationHistory[]>('/credential-verifications', { signal });
}

export function fetchSettings(signal?: AbortSignal): Promise<ControlSettings> {
  return request<ControlSettings>('/settings', { signal });
}

/** `GET /beta`: the free-beta rules, abuse limits, retention and admin flag. */
export function fetchBetaStatus(signal?: AbortSignal): Promise<BetaStatus> {
  return request<BetaStatus>('/beta', { signal });
}

/** `GET /beta/invites`: platform-admin only. */
export function fetchBetaInvites(signal?: AbortSignal): Promise<BetaInvite[]> {
  return request<BetaInvite[]>('/beta/invites', { signal });
}

/** `POST /beta/invites`: the token is in the answer exactly once. */
export function createBetaInvite(
  invite: { email: string; role?: BetaInvite['role'] },
  signal?: AbortSignal,
): Promise<BetaInviteCreated> {
  return request<BetaInviteCreated>('/beta/invites', {
    method: 'POST',
    body: JSON.stringify(invite),
    signal,
  });
}

export async function revokeBetaInvite(id: string, signal?: AbortSignal): Promise<void> {
  await request<void>(`/beta/invites/${encodeURIComponent(id)}`, { method: 'DELETE', signal });
}

/** `GET /workspace/exports`: stored exports that have not expired. */
export function fetchAccountExports(signal?: AbortSignal): Promise<AccountExportSummary[]> {
  return request<AccountExportSummary[]>('/workspace/exports', { signal });
}

/** `POST /workspace/exports`: builds one export document. */
export function createAccountExport(signal?: AbortSignal): Promise<AccountExportSummary> {
  return request<AccountExportSummary>('/workspace/exports', { method: 'POST', signal });
}

/** `GET /workspace/exports/:id`: the stored export document. */
export function fetchAccountExport(
  id: string,
  signal?: AbortSignal,
): Promise<AccountExportSummary & { formatVersion: 1; document: Record<string, unknown> }> {
  return request(`/workspace/exports/${encodeURIComponent(id)}`, { signal });
}

/** `GET /workspace/deletion`: the pending or past deletion, or null. */
export function fetchAccountDeletion(signal?: AbortSignal): Promise<AccountDeletionState | null> {
  return request<AccountDeletionState | null>('/workspace/deletion', { signal });
}

/** `POST /workspace/deletion`: schedules the purge after the retention window. */
export function requestAccountDeletion(
  reason?: string,
  signal?: AbortSignal,
): Promise<AccountDeletionState> {
  return request<AccountDeletionState>('/workspace/deletion', {
    method: 'POST',
    body: JSON.stringify({ reason }),
    signal,
  });
}

/** `DELETE /workspace/deletion`: cancels a pending deletion. */
export function cancelAccountDeletion(signal?: AbortSignal): Promise<AccountDeletionState> {
  return request<AccountDeletionState>('/workspace/deletion', { method: 'DELETE', signal });
}

/** `PUT /settings/credentials`: store one Credential field (empty removes it). */
export function updateCredential(
  update: {
    provider: string;
    account?: string;
    capability: Capability;
    field: string;
    value: string;
  },
  signal?: AbortSignal,
): Promise<CredentialField> {
  return request<CredentialField>('/settings/credentials', {
    method: 'PUT',
    body: JSON.stringify(update),
    signal,
  });
}

/** `POST /settings/accounts`: create one Account under a Provider. */
export function createAccount(
  create: { provider: string; account: string; note?: string; email?: string },
  signal?: AbortSignal,
): Promise<AccountSummary> {
  return request<AccountSummary>('/settings/accounts', {
    method: 'POST',
    body: JSON.stringify(create),
    signal,
  });
}

/** `PUT /settings/accounts`: rename and/or re-annotate one Account. */
export function updateAccount(
  update: {
    provider: string;
    account: string;
    renameTo?: string;
    note?: string | null;
    email?: string | null;
  },
  signal?: AbortSignal,
): Promise<AccountSummary> {
  return request<AccountSummary>('/settings/accounts', {
    method: 'PUT',
    body: JSON.stringify(update),
    signal,
  });
}

export async function deleteAccount(
  provider: string,
  account: string,
  signal?: AbortSignal,
): Promise<void> {
  await request<void>(`/settings/accounts?${new URLSearchParams({ provider, account })}`, {
    method: 'DELETE',
    signal,
  });
}

function get<T>(
  path: string,
  params: Record<string, string | number | undefined>,
  signal?: AbortSignal,
) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') query.set(key, String(value));
  }
  return request<T>(query.size ? `${path}?${query}` : path, { signal });
}

export function fetchAdapterSurfaces(signal?: AbortSignal) {
  return get<AdapterSurface[]>('/adapter-surfaces', {}, signal);
}

export function fetchInventory(
  scope: Required<InventoryQuery> & { regions?: 'all' },
  signal?: AbortSignal,
) {
  return get<InventoryReport>('/inventory', scope, signal);
}

export function checkCredentials(scope: Required<InventoryQuery>, signal?: AbortSignal) {
  return get<CredentialVerification>('/credentials-check', scope, signal);
}

export function fetchQuotaObservations(scope: Required<InventoryQuery>, signal?: AbortSignal) {
  return get<{ report: QuotaReport; resetsAt: string | null; history: QuotaObservation[] }>(
    '/quota-observations',
    scope,
    signal,
  );
}

export function fetchDiagnostics(signal?: AbortSignal) {
  return get<SystemDiagnostics>('/diagnostics', {}, signal);
}

export function fetchRoutingReadiness(signal?: AbortSignal) {
  return get<RoutingReadiness[]>('/routing-readiness', {}, signal);
}

export function fetchChanges(signal?: AbortSignal) {
  return get<ControlChange[]>('/control-changes', {}, signal);
}

/** `GET /cloudflare/products`: the product catalog and R2 path states. */
export function fetchCloudflareProducts(signal?: AbortSignal): Promise<CloudflareProductCatalog> {
  return request<CloudflareProductCatalog>('/cloudflare/products', { signal });
}

/** `GET /cloudflare/products/inventory`: every product's first page. */
export function fetchCloudflareInventory(
  query: CloudflareInventoryQuery,
  signal?: AbortSignal,
): Promise<CloudflareInventoryResponse> {
  return get<CloudflareInventoryResponse>('/cloudflare/products/inventory', query, signal);
}

/** `GET /cloudflare/products/inventory/{product}`: one product's page. */
export function fetchCloudflareProductPage(
  product: CloudflareProductId,
  query: CloudflareProductPageQuery,
  signal?: AbortSignal,
): Promise<CloudflareProductInventory> {
  return get<CloudflareProductInventory>(
    `/cloudflare/products/inventory/${product}`,
    query,
    signal,
  );
}

/** `GET /cloudflare/products/{product}/resources/{id}`: best-effort sections. */
export function fetchCloudflareResourceDetail(
  product: CloudflareProductId,
  id: string,
  query: CloudflareInventoryQuery,
  signal?: AbortSignal,
): Promise<CloudflareResourceDetail> {
  return get<CloudflareResourceDetail>(
    `/cloudflare/products/${product}/resources/${encodeURIComponent(id)}`,
    query,
    signal,
  );
}

/** `POST /cloudflare/products/{product}/actions`: one product-owned action. */
export function runCloudflareProductAction(
  product: CloudflareProductId,
  action: CloudflareActionRequest,
  signal?: AbortSignal,
): Promise<CloudflareActionResult> {
  return request<CloudflareActionResult>(`/cloudflare/products/${product}/actions`, {
    method: 'POST',
    body: JSON.stringify(action),
    signal,
  });
}

/** `GET /cloudflare/products/r2/policy`: bucket lookup and permission groups. */
export function fetchR2BucketPolicy(
  query: { bucket: string; account?: string; jurisdiction?: R2Jurisdiction },
  signal?: AbortSignal,
): Promise<R2BucketPolicy> {
  return get<R2BucketPolicy>('/cloudflare/products/r2/policy', query, signal);
}

/** `GET /cloudflare/products/r2/keys`: issued R2 keys, never their secrets. */
export function fetchR2Keys(signal?: AbortSignal): Promise<R2AccessKeySummary[]> {
  return request<R2AccessKeySummary[]>('/cloudflare/products/r2/keys', { signal });
}

/** `POST /cloudflare/products/r2/keys`: issue one key for an existing bucket. */
export function issueR2Key(
  input: R2AccessKeyRequest,
  signal?: AbortSignal,
): Promise<R2AccessKeyIssued> {
  return request<R2AccessKeyIssued>('/cloudflare/products/r2/keys', {
    method: 'POST',
    body: JSON.stringify(input),
    signal,
  });
}

/** `POST /cloudflare/products/r2/keys/{id}/rotate`: issue the next key version. */
export function rotateR2Key(
  id: string,
  input: R2KeyRotationRequest = {},
  signal?: AbortSignal,
): Promise<R2AccessKeyIssued> {
  return request<R2AccessKeyIssued>(
    `/cloudflare/products/r2/keys/${encodeURIComponent(id)}/rotate`,
    { method: 'POST', body: JSON.stringify(input), signal },
  );
}

/** `DELETE /cloudflare/products/r2/keys/{id}`: revoke one provider token. */
export function revokeR2Key(id: string, signal?: AbortSignal): Promise<R2AccessKeySummary> {
  return request<R2AccessKeySummary>(`/cloudflare/products/r2/keys/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    signal,
  });
}

/** `POST /cloudflare/products/r2/bucket-runs`: create a bucket and key. */
export function startR2BucketRun(
  input: R2BucketRunRequest,
  signal?: AbortSignal,
): Promise<R2BucketRunLaunch> {
  return request<R2BucketRunLaunch>('/cloudflare/products/r2/bucket-runs', {
    method: 'POST',
    body: JSON.stringify(input),
    signal,
  });
}

/** `GET /cloudflare/products/r2/bucket-runs/{id}`: one Run's recorded state. */
export function fetchR2BucketRun(id: string, signal?: AbortSignal): Promise<R2BucketRun> {
  return request<R2BucketRun>(`/cloudflare/products/r2/bucket-runs/${encodeURIComponent(id)}`, {
    signal,
  });
}

/** `POST /cloudflare/products/r2/bucket-runs/{id}/reconcile`: retry compensation. */
export function reconcileR2BucketRun(id: string, signal?: AbortSignal): Promise<R2BucketRun> {
  return request<R2BucketRun>(
    `/cloudflare/products/r2/bucket-runs/${encodeURIComponent(id)}/reconcile`,
    { method: 'POST', signal },
  );
}

/** `GET /settings/oracle-cloud-connection/accounts`: the OCI connection state. */
export function fetchOracleCloudConnection(
  signal?: AbortSignal,
): Promise<OracleCloudConnectionReport> {
  return request<OracleCloudConnectionReport>('/settings/oracle-cloud-connection/accounts', {
    signal,
  });
}

/** `GET /upstash/products/bandwidth`: the measured free bandwidth of one Account. */
export function fetchUpstashBandwidth(
  account: string,
  signal?: AbortSignal,
): Promise<UpstashBandwidthReport> {
  return get<UpstashBandwidthReport>('/upstash/products/bandwidth', { account }, signal);
}

/** `GET /upstash/products/inventory`: Redis, QStash and Vector resources. */
export function fetchUpstashInventory(
  account: string,
  signal?: AbortSignal,
): Promise<UpstashInventoryReport> {
  return get<UpstashInventoryReport>('/upstash/products/inventory', { account }, signal);
}

/** `GET /settings/aws-connection/accounts`: the AWS Account scopes. */
export function fetchAwsConnection(signal?: AbortSignal): Promise<AwsConnectionReport> {
  return request<AwsConnectionReport>('/settings/aws-connection/accounts', { signal });
}

/** `GET /aws/products/inventory`: the Cloud Control resources of one AWS Account. */
export function fetchAwsInventory(
  account: string,
  signal?: AbortSignal,
): Promise<AwsInventoryReport> {
  return get<AwsInventoryReport>('/aws/products/inventory', { account }, signal);
}

/** `GET /settings/aws-connection/verify`: a bounded read of the key pair and region. */
export function fetchAwsVerification(
  account: string,
  signal?: AbortSignal,
): Promise<AwsVerification> {
  return get<AwsVerification>('/settings/aws-connection/verify', { account }, signal);
}

/** `PUT /settings/aws-connection/accounts/{account}/scope`: the region scope. */
export function saveAwsScope(account: string, scope: AwsScope): Promise<unknown> {
  return request(`/settings/aws-connection/accounts/${encodeURIComponent(account)}/scope`, {
    method: 'PUT',
    body: JSON.stringify(scope),
  });
}

/** `GET /settings/google-cloud-connection/accounts`: the Google Cloud Account scopes. */
export function fetchGoogleCloudConnection(
  signal?: AbortSignal,
): Promise<GoogleCloudConnectionReport> {
  return request<GoogleCloudConnectionReport>('/settings/google-cloud-connection/accounts', {
    signal,
  });
}

/** `GET /google-cloud/products/inventory`: the Cloud Asset inventory of one Account. */
export function fetchGoogleCloudInventory(
  account: string,
  signal?: AbortSignal,
): Promise<GoogleCloudInventoryReport> {
  return get<GoogleCloudInventoryReport>('/google-cloud/products/inventory', { account }, signal);
}

/** `GET /settings/google-cloud-connection/verify`: a bounded read of the key and scope. */
export function fetchGoogleCloudVerification(
  account: string,
  signal?: AbortSignal,
): Promise<GoogleCloudVerification> {
  return get<GoogleCloudVerification>(
    '/settings/google-cloud-connection/verify',
    { account },
    signal,
  );
}

/** `PUT /settings/google-cloud-connection/accounts/{account}/scope`: the project/organization. */
export function saveGoogleCloudScope(account: string, scope: GoogleCloudScope): Promise<unknown> {
  return request(
    `/settings/google-cloud-connection/accounts/${encodeURIComponent(account)}/scope`,
    { method: 'PUT', body: JSON.stringify(scope) },
  );
}

/** `GET /settings/azure-connection/accounts`: the Azure Account scopes. */
export function fetchAzureConnection(signal?: AbortSignal): Promise<AzureConnectionReport> {
  return request<AzureConnectionReport>('/settings/azure-connection/accounts', { signal });
}

/** `GET /azure/products/inventory`: the ARM resources of one Azure Account. */
export function fetchAzureInventory(
  account: string,
  signal?: AbortSignal,
): Promise<AzureInventoryReport> {
  return get<AzureInventoryReport>('/azure/products/inventory', { account }, signal);
}

/** `GET /settings/azure-connection/verify`: a bounded read of the principal and scope. */
export function fetchAzureVerification(
  account: string,
  signal?: AbortSignal,
): Promise<AzureVerification> {
  return get<AzureVerification>('/settings/azure-connection/verify', { account }, signal);
}

/** `PUT /settings/azure-connection/accounts/{account}/scope`: the tenant/subscription. */
export function saveAzureScope(account: string, scope: AzureScope): Promise<unknown> {
  return request(`/settings/azure-connection/accounts/${encodeURIComponent(account)}/scope`, {
    method: 'PUT',
    body: JSON.stringify(scope),
  });
}

/** `GET /settings/neon-connection/accounts`: the Neon Account scopes. */
export function fetchNeonConnection(signal?: AbortSignal): Promise<NeonConnectionReport> {
  return request<NeonConnectionReport>('/settings/neon-connection/accounts', { signal });
}

/** `GET /neon/products/inventory`: the projects of one Neon Account. */
export function fetchNeonInventory(
  account: string,
  signal?: AbortSignal,
): Promise<NeonInventoryReport> {
  return get<NeonInventoryReport>('/neon/products/inventory', { account }, signal);
}

/** `GET /settings/neon-connection/verify`: a bounded read of the key and scope. */
export function fetchNeonVerification(
  account: string,
  signal?: AbortSignal,
): Promise<NeonVerification> {
  return get<NeonVerification>('/settings/neon-connection/verify', { account }, signal);
}

/** `GET /settings/supabase-connection/accounts`: the Supabase Account scopes. */
export function fetchSupabaseConnection(signal?: AbortSignal): Promise<SupabaseConnectionReport> {
  return request<SupabaseConnectionReport>('/settings/supabase-connection/accounts', { signal });
}

/** `GET /supabase/products/inventory`: the project, buckets and functions. */
export function fetchSupabaseInventory(
  account: string,
  signal?: AbortSignal,
): Promise<SupabaseInventoryReport> {
  return get<SupabaseInventoryReport>('/supabase/products/inventory', { account }, signal);
}

/** `GET /settings/supabase-connection/verify`: a bounded read of the token and scope. */
export function fetchSupabaseVerification(
  account: string,
  signal?: AbortSignal,
): Promise<SupabaseVerification> {
  return get<SupabaseVerification>('/settings/supabase-connection/verify', { account }, signal);
}

/** `POST /supabase/products/actions`: one bucket action for an Account. */
export function runSupabaseAction(
  action: SupabaseActionRequest,
  signal?: AbortSignal,
): Promise<SupabaseActionResult> {
  return request<SupabaseActionResult>('/supabase/products/actions', {
    method: 'POST',
    body: JSON.stringify(action),
    signal,
  });
}

/** `GET /settings/turso-connection/accounts`: the Turso Account scopes. */
export function fetchTursoConnection(signal?: AbortSignal): Promise<TursoConnectionReport> {
  return request<TursoConnectionReport>('/settings/turso-connection/accounts', { signal });
}

/** `GET /turso/products/inventory`: the organization databases of one Account. */
export function fetchTursoInventory(
  account: string,
  signal?: AbortSignal,
): Promise<TursoInventoryReport> {
  return get<TursoInventoryReport>('/turso/products/inventory', { account }, signal);
}

/** `GET /settings/turso-connection/verify`: a bounded read of the token and scope. */
export function fetchTursoVerification(
  account: string,
  signal?: AbortSignal,
): Promise<TursoVerification> {
  return get<TursoVerification>('/settings/turso-connection/verify', { account }, signal);
}

/** `GET /settings/mongodb-atlas-connection/accounts`: the Atlas Account scopes. */
export function fetchAtlasConnection(signal?: AbortSignal): Promise<AtlasConnectionReport> {
  return request<AtlasConnectionReport>('/settings/mongodb-atlas-connection/accounts', {
    signal,
  });
}

/** `GET /mongodb-atlas/products/inventory`: the clusters of one Atlas Account. */
export function fetchAtlasInventory(
  account: string,
  signal?: AbortSignal,
): Promise<AtlasInventoryReport> {
  return get<AtlasInventoryReport>('/mongodb-atlas/products/inventory', { account }, signal);
}

/** `GET /settings/mongodb-atlas-connection/verify`: the Digest read of the key pair. */
export function fetchAtlasVerification(
  account: string,
  signal?: AbortSignal,
): Promise<AtlasVerification> {
  return get<AtlasVerification>('/settings/mongodb-atlas-connection/verify', { account }, signal);
}

/** `GET /settings/vercel-connection/accounts`: the Vercel Account scopes. */
export function fetchVercelConnection(signal?: AbortSignal): Promise<VercelConnectionReport> {
  return request<VercelConnectionReport>('/settings/vercel-connection/accounts', { signal });
}

/** `GET /vercel/products/inventory`: the deployments of one Vercel Account. */
export function fetchVercelInventory(
  account: string,
  signal?: AbortSignal,
): Promise<VercelInventoryReport> {
  return get<VercelInventoryReport>('/vercel/products/inventory', { account }, signal);
}

/** `GET /settings/vercel-connection/verify`: a bounded read of the token and scope. */
export function fetchVercelVerification(
  account: string,
  signal?: AbortSignal,
): Promise<VercelVerification> {
  return get<VercelVerification>('/settings/vercel-connection/verify', { account }, signal);
}

/** `PUT /settings/vercel-connection/accounts/{account}/scope`: the team/project scope. */
export function saveVercelScope(account: string, scope: VercelScope): Promise<unknown> {
  return request(`/settings/vercel-connection/accounts/${encodeURIComponent(account)}/scope`, {
    method: 'PUT',
    body: JSON.stringify(scope),
  });
}

/** `GET /settings/github-connection/accounts`: the GitHub Account scopes. */
export function fetchGithubConnection(signal?: AbortSignal): Promise<GithubConnectionReport> {
  return request<GithubConnectionReport>('/settings/github-connection/accounts', { signal });
}

/** `GET /github/products/inventory`: the Actions workflows of one GitHub Account. */
export function fetchGithubInventory(
  account: string,
  signal?: AbortSignal,
): Promise<GithubInventoryReport> {
  return get<GithubInventoryReport>('/github/products/inventory', { account }, signal);
}

/** `GET /settings/github-connection/verify`: a bounded read of the token and Actions access. */
export function fetchGithubVerification(
  account: string,
  signal?: AbortSignal,
): Promise<GithubVerification> {
  return get<GithubVerification>('/settings/github-connection/verify', { account }, signal);
}

/** `PUT /settings/github-connection/accounts/{account}/scope`: the organization/repository. */
export function saveGithubScope(account: string, scope: GithubScope): Promise<unknown> {
  return request(`/settings/github-connection/accounts/${encodeURIComponent(account)}/scope`, {
    method: 'PUT',
    body: JSON.stringify(scope),
  });
}

/** `GET /settings/grafana-cloud-connection/accounts`: the Grafana Cloud Account scopes. */
export function fetchGrafanaCloudConnection(
  signal?: AbortSignal,
): Promise<GrafanaCloudConnectionReport> {
  return request<GrafanaCloudConnectionReport>('/settings/grafana-cloud-connection/accounts', {
    signal,
  });
}

/** `GET /grafana-cloud/products/inventory`: the stacks of one Grafana Cloud Account. */
export function fetchGrafanaCloudInventory(
  account: string,
  signal?: AbortSignal,
): Promise<GrafanaCloudInventoryReport> {
  return get<GrafanaCloudInventoryReport>('/grafana-cloud/products/inventory', { account }, signal);
}

/** `GET /settings/grafana-cloud-connection/verify`: a bounded read of the token and organization. */
export function fetchGrafanaCloudVerification(
  account: string,
  signal?: AbortSignal,
): Promise<GrafanaCloudVerification> {
  return get<GrafanaCloudVerification>(
    '/settings/grafana-cloud-connection/verify',
    { account },
    signal,
  );
}

/** `PUT /settings/grafana-cloud-connection/accounts/{account}/scope`: the organization. */
export function saveGrafanaCloudScope(account: string, scope: GrafanaCloudScope): Promise<unknown> {
  return request(
    `/settings/grafana-cloud-connection/accounts/${encodeURIComponent(account)}/scope`,
    { method: 'PUT', body: JSON.stringify(scope) },
  );
}

/** `GET /settings/sentry-connection/accounts`: the Sentry Account scopes. */
export function fetchSentryConnection(signal?: AbortSignal): Promise<SentryConnectionReport> {
  return request<SentryConnectionReport>('/settings/sentry-connection/accounts', { signal });
}

/** `GET /sentry/products/inventory`: the projects of one Sentry Account. */
export function fetchSentryInventory(
  account: string,
  signal?: AbortSignal,
): Promise<SentryInventoryReport> {
  return get<SentryInventoryReport>('/sentry/products/inventory', { account }, signal);
}

/** `GET /settings/sentry-connection/verify`: a bounded read of the token and scope. */
export function fetchSentryVerification(
  account: string,
  signal?: AbortSignal,
): Promise<SentryVerification> {
  return get<SentryVerification>('/settings/sentry-connection/verify', { account }, signal);
}

/** `PUT /settings/sentry-connection/accounts/{account}/scope`: the organization. */
export function saveSentryScope(account: string, scope: SentryScope): Promise<unknown> {
  return request(`/settings/sentry-connection/accounts/${encodeURIComponent(account)}/scope`, {
    method: 'PUT',
    body: JSON.stringify(scope),
  });
}
