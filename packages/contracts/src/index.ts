/**
 * The control center's HTTP contract, shared by the API, the dashboard and
 * the MCP adapter.
 *
 * Types only (plus the Provider/Capability vocabulary): each app owns its
 * behavior, but a request or answer shape changes here once and every side
 * sees it.
 */

import type { CloudflareConnectionStatus } from './cloudflare';

/** The free-tier platforms the control center can dispatch to. */
export const PROVIDER_NAMES = [
  'cloudflare',
  'oracle-cloud',
  'vercel',
  'firecrawl',
  'context7',
  'neon',
  'supabase',
  'turso',
  'upstash',
  'resend',
  'aws',
  'google-cloud',
  'azure',
  'github',
  'grafana-cloud',
  'mongodb-atlas',
  'sentry',
] as const;

export type ProviderName = (typeof PROVIDER_NAMES)[number];

/**
 * Providers withdrawn from service while their code stays in the repository.
 *
 * A disabled Provider keeps its catalog entry, modules, adapters, contract
 * tests and UI components, but it is not registered in the API composition
 * root: it is absent from the Provider directory, its routes are not mounted
 * and `OSTIA_PROVIDERS` cannot enable it. This is a code change, not a
 * runtime toggle - see docs/architecture/module-boundaries.md for the reason
 * and the re-enable procedure.
 *
 * Oracle Cloud is disabled after Oracle locked the maintainer tenancy:
 * docs/legal/provider-tos-review.md has the lock analysis.
 */
export const DISABLED_PROVIDER_NAMES = ['oracle-cloud'] as const;

/** A Provider name that is temporarily withdrawn from service. */
export type DisabledProviderName = (typeof DISABLED_PROVIDER_NAMES)[number];

/** The Capability set is the stable public vocabulary (ADR 0008). */
export const CAPABILITIES = [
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
] as const;

export type Capability = (typeof CAPABILITIES)[number];

/**
 * How one Provider appears in the directory right now.
 *
 * `configured` - every declared Capability is ready; `partial` - some are;
 * `config-only` - configurable but no live adapter; `unauthorized` - the
 * Provider rejected the stored Credentials; `unsupported` - this deployment
 * does not serve it; `empty` - registered with nothing configured.
 */
export const PROVIDER_DIRECTORY_STATES = [
  'configured',
  'partial',
  'config-only',
  'unauthorized',
  'unsupported',
  'empty',
] as const;

export type ProviderDirectoryState = (typeof PROVIDER_DIRECTORY_STATES)[number];

/** The wire shape of `GET /providers`: no secret material, ever. */
export type ProviderInventoryEntry = {
  readonly name: ProviderName;
  readonly capabilities: readonly Capability[];
  readonly configured: boolean;
  /** The directory state; omitted by clients that predate the Ostia composition root. */
  readonly state?: ProviderDirectoryState;
  /** One line explaining `state`; never secret material. */
  readonly detail?: string;
};

/** A named credential set under one Provider (GLOSSARY: Account). */
export type AccountName = string;

/** One Account's non-secret metadata. */
export type AccountSummary = {
  readonly provider: ProviderName;
  readonly account: AccountName;
  readonly note: string | null;
  readonly email: string | null;
};

/** A new Account to create under one Provider. */
export type AccountCreate = {
  readonly provider: ProviderName;
  readonly account: AccountName;
  readonly note?: string;
  readonly email?: string;
};

export type OracleSigningKey = {
  readonly oracleOcid: string;
  readonly oracleUserOcid: string;
  readonly oracleFingerprint: string;
  readonly oraclePrivateKey: string;
  readonly oracleRegion: string;
};

export type OracleAccountDefaults = OracleSigningKey & { readonly oracleCompartmentId: string };

export type OracleAccountUpdate = {
  readonly account: AccountName;
  readonly oracleRegion: string;
  readonly oracleCompartmentId: string;
  readonly signingKey?: Pick<
    OracleSigningKey,
    'oracleUserOcid' | 'oracleFingerprint' | 'oraclePrivateKey'
  >;
};

export type OracleScope = {
  readonly tenancy: string;
  readonly region: string;
  readonly compartment: string;
  readonly topicId?: string;
};

export type OracleScopeDiscovery = {
  readonly regions: readonly { name: string; home: boolean }[];
  readonly compartments: readonly { id: string; name: string }[];
  readonly warnings: readonly string[];
};

export type OracleTopic = { readonly id: string; readonly name: string };

/** A change to one Account: rename and/or metadata; null clears a field. */
export type AccountUpdate = {
  readonly provider: ProviderName;
  readonly account: AccountName;
  readonly renameTo?: AccountName;
  readonly note?: string | null;
  readonly email?: string | null;
};

/** Where one Credential field's value comes from. `encrypted-store` is the hosted Control state (D1). */
export type CredentialSource = 'file' | 'encrypted-store' | 'environment' | 'missing';

/** One declared Credential field: set or not and from where - never its value. */
export type CredentialField = {
  readonly provider: ProviderName;
  readonly account: AccountName;
  readonly capability: Capability;
  readonly field: string;
  readonly configured: boolean;
  readonly required?: boolean;
  readonly source: CredentialSource;
  readonly shared?: boolean;
  readonly accountShared?: boolean;
  readonly shareable?: boolean;
  readonly oracleScope?: OracleScope;
};

/** One Credential field to store; an empty value removes it from the file. */
export type CredentialUpdate = {
  readonly provider: ProviderName;
  /** The account to write under; the default account when omitted. */
  readonly account?: AccountName;
  readonly capability: Capability;
  readonly field: string;
  readonly value: string;
};

/** Changes committed together for one service and account. */
export type ServiceCredentialUpdate = Omit<CredentialUpdate, 'field' | 'value'> & {
  readonly fields: readonly Pick<CredentialUpdate, 'field' | 'value'>[];
};

/** How many calls one Account allows for one Capability in the quota window. */
export type QuotaUsage = {
  readonly limit: number;
  readonly used: number;
  readonly remaining: number;
};

export type QuotaWindow =
  | { kind: 'day' | 'week' | 'month'; startsAt?: string; endsAt: string }
  | { kind: 'rolling'; startsAt: string; endsAt: string; durationMs: number }
  | { kind: 'lifetime'; startsAt?: string; endsAt: null };

export type QuotaMeasurement = {
  readonly source: string;
  readonly observedAt: string;
  readonly expiresAt: string;
  readonly resetsAt: string | null;
  readonly metrics: readonly (QuotaUsage & {
    metric: string;
    unit: string;
    window: QuotaWindow;
    selfUsed: number;
  })[];
};

/** One Provider Account and Capability, with its headroom percentage. */
export type QuotaSnapshot = {
  readonly provider: ProviderName;
  readonly account: AccountName;
  readonly capability: Capability;
  /** Remaining fraction of the allowance, 0-100; null when unknown. */
  readonly headroomPercent: number | null;
  readonly usage: QuotaUsage | null;
  readonly measurement?: QuotaMeasurement;
};

/** One Provider Account and Capability as the quota API reports it. */
export type QuotaReport = QuotaSnapshot & {
  readonly observedAt?: string;
  readonly source?: string | null;
  /** The headroom as a zero-to-one fraction, 0 when it is unknown (fail-closed). */
  readonly headroom: number;
  /** Whether the allowance is unknown; the router treats it as exhausted. */
  readonly unknown: boolean;
  /**
   * Why the scope can or cannot route, from the same judgement Analytics and
   * Overview use. Always set on GET /quotas; the router never guesses from a
   * missing number.
   */
  readonly reason?: ScopeReason;
  /** Whether the router treats this scope as configured; false means a credential is missing. */
  readonly configured?: boolean;
  readonly eligibility?: readonly RouteEligibility[];
};

/** `GET /settings`: the control center's runtime configuration. */
export type ControlSettings = {
  readonly dataDir: string;
  readonly quotaWindow: { readonly startedAt: string; readonly resetsAt: string };
  readonly quotas: Readonly<
    Partial<Record<ProviderName, Readonly<Partial<Record<Capability, number>>>>>
  >;
  readonly quotaCacheTtlMs: number;
  readonly apiUrl: string | null;
  readonly proxyStatusUrl: string;
  readonly credentials: {
    readonly path: string;
    readonly present: boolean;
    readonly accounts: readonly AccountSummary[];
    readonly fields: readonly CredentialField[];
    readonly cloudflare?: CloudflareConnectionStatus;
  };
};

/** Why the router chose a Provider (GLOSSARY: Routing decision). */
export const ROUTING_REASONS = ['pinned', 'highest-headroom', 'fallback'] as const;
export type RoutingReason = (typeof ROUTING_REASONS)[number];

/** How the send ended. */
export const ROUTING_OUTCOMES = ['sent', 'failed'] as const;
export type RoutingOutcome = (typeof ROUTING_OUTCOMES)[number];

/** One recorded routing decision. */
export type RoutingDecision = {
  /** Older decisions have no request correlation metadata. */
  readonly requestId?: string | null;
  readonly operation?: RoutingOperation | null;
  readonly final?: boolean;
  readonly id: number;
  readonly provider: ProviderName | null;
  /** The Account chosen within the Provider; null on pre-account decisions. */
  readonly account: AccountName | null;
  readonly capability: Capability;
  readonly reason: RoutingReason;
  /** Headroom percentage the router saw for the chosen Account, when known. */
  readonly headroomPercent: number | null;
  readonly outcome: RoutingOutcome;
  /** The error message when the outcome is `failed`; never secret material. */
  readonly detail: string | null;
  readonly createdAt: string;
};

/** The decision before it is stored. */
export type NewRoutingDecision = Omit<RoutingDecision, 'id' | 'createdAt'>;

/** The `POST /notify` request body. */
export type NotifyRequest = {
  readonly message: string;
  /** Pins the request to one Provider, bypassing routing. */
  readonly provider?: string;
  /** Narrows routing to one Account of each Provider. */
  readonly account?: string;
  /** Expected topic for an explicitly scoped OCI Notifications request. */
  readonly oracleTopicId?: string;
};

/** The `POST /act` request body: one Act depth for a Capability. */
export type ActRequest = {
  readonly capability: string;
  /** Pins the request to one Provider, bypassing routing. */
  readonly provider?: string;
  /** Narrows routing to one Account of each Provider. */
  readonly account?: string;
  /** The operation's input, e.g. `{ query }` for search or `{ prompt }` for ai. */
  readonly input?: Readonly<Record<string, unknown>>;
};

/** The `POST /provision` request body: create or destroy one resource. */
export type ProvisionRequest = {
  readonly capability: string;
  /** The resource kind, e.g. `d1-database`; the adapter rejects a kind it does not own. */
  readonly kind: string;
  /** The resource's name (create) or id (destroy). */
  readonly name: string;
  readonly action: 'create' | 'destroy';
  /** Pins the request to one Provider, bypassing routing. */
  readonly provider?: string;
  /** Narrows routing to one Account of each Provider. */
  readonly account?: string;
  /** Non-secret options for the operation. */
  readonly options?: Readonly<Record<string, unknown>>;
};

/** `GET /pin` and `POST /pin`: the routing pin, or null when routing is automatic. */
export type PinState = { readonly provider: ProviderName | null };

/** `GET /inventory`: one Provider Account's resources for one Capability. */
export type InventoryQuery = {
  readonly provider: string;
  readonly capability: string;
  /** Reads one Account; the default account when omitted. */
  readonly account?: string;
};

/** The answer to `POST /notify`: the decision plus the delivery id. */
export type NotifyResult = RoutingDecision & { readonly delivery: string | null };

/** One resource a Provider holds for a Capability. */
export type InventoryResource = {
  readonly id: string;
  readonly kind: string;
  readonly name?: string;
  readonly consoleUrl?: string;
  readonly metadata?: Readonly<Record<string, InventoryMetadata>>;
};

export type InventoryMetadata = string | number | boolean | readonly string[];

/** What one Inventory depth found, with quota headroom. */
export type InventoryReport = {
  readonly resources: readonly InventoryResource[];
  readonly headroom: number | 'unknown';
  readonly warnings?: readonly string[];
};

/** One operation an Act depth executes. */
export type ActInput = Readonly<Record<string, unknown>>;

/** What one Act depth produced. */
export type ActResult = {
  readonly delivery?: string;
  readonly detail?: Readonly<Record<string, unknown>>;
};

/** One resource a Provision depth creates or destroys. */
export type ProvisionInput = {
  readonly action: 'create' | 'destroy';
  readonly kind: string;
  readonly name: string;
  readonly options?: Readonly<Record<string, unknown>>;
};

/** What one Provision depth produced. */
export type ProvisionResult = {
  readonly kind: string;
  readonly name: string;
  readonly resourceId?: string;
  readonly action: 'create' | 'destroy';
};

/** The answer to `POST /act`: the decision plus the Act depth's detail. */
export type ActRouteResult = {
  readonly requestId?: string | null;
  readonly id: number;
  readonly provider: ProviderName | null;
  readonly account: AccountName | null;
  readonly capability: Capability;
  readonly reason: RoutingReason;
  readonly headroomPercent: number | null;
  readonly outcome: RoutingOutcome;
  readonly detail: Readonly<Record<string, unknown>> | string | null;
  readonly createdAt: string;
};

/** The answer to `POST /provision`: the decision plus the resource or the failure. */
export type ProvisionRouteResult = {
  readonly id: number;
  readonly provider: ProviderName | null;
  readonly account: AccountName | null;
  readonly capability: Capability;
  readonly reason: RoutingReason;
  readonly headroomPercent: number | null;
  readonly outcome: RoutingOutcome;
  readonly detail: ProvisionResult | string | null;
  readonly createdAt: string;
};

/** `GET /whoami`: one Account's identity and Credential field state, masked. */
export type WhoamiField = {
  readonly field: string;
  readonly source: CredentialSource;
  /** A short mask such as `sup…oken`; null when the field has no value. */
  readonly masked: string | null;
};

export type WhoamiResponse = {
  readonly provider: ProviderName;
  readonly capability: Capability;
  readonly account: AccountName;
  readonly configured: boolean;
  readonly metadata: { readonly note: string | null; readonly email: string | null };
  readonly fields: readonly WhoamiField[];
};

/** The routing action a request asks Control to perform. */
export type RoutingOperation = 'notify' | 'act' | 'create' | 'destroy';

export type RoutingScope = {
  readonly operation: RoutingOperation;
  readonly capability: Capability;
  readonly provider?: ProviderName;
  readonly account?: AccountName;
  readonly kind?: string;
};

export type RoutingCandidateStatus =
  | 'selected'
  | 'fallback'
  | 'not-configured'
  | 'unsupported'
  | 'outside-pin'
  | 'outside-account'
  | 'unknown-quota'
  | 'exhausted'
  | 'pinned-alternative'
  | 'blocked';

export type RoutingPreview = {
  readonly mode: 'request-pin' | 'global-pin' | 'automatic';
  readonly target: ProviderName | null;
  readonly blockedByAllowance: boolean;
  readonly candidates: readonly {
    readonly provider: ProviderName;
    readonly account: AccountName;
    readonly headroomPercent: number | null;
    readonly status: RoutingCandidateStatus;
  }[];
};

export type DecisionQuery = {
  readonly limit?: number;
  readonly before?: number;
  readonly from?: string;
  readonly to?: string;
  readonly provider?: ProviderName;
  readonly account?: AccountName;
  readonly capability?: Capability;
  readonly outcome?: RoutingOutcome;
};

export type DecisionPage = {
  readonly decisions: RoutingDecision[];
  readonly nextBefore: number | null;
};

export type AdapterSurface = {
  readonly provider: ProviderName;
  readonly capability: Capability;
  readonly account: AccountName;
  readonly configured: boolean;
  readonly inventory: 'remote' | 'configuration';
  readonly act: boolean;
  readonly provisionKinds: readonly { kind: string; inventoryKind: string }[];
  readonly r2BucketWithKey?: boolean;
};

export type CredentialVerification = {
  readonly state: 'verified' | 'incomplete' | 'unsupported' | 'rejected' | 'unavailable';
  readonly checkedAt: string;
  readonly message: string;
};

export type CredentialVerificationHistory = {
  readonly provider: ProviderName;
  readonly account: AccountName;
  readonly capability: Capability;
  readonly history: readonly (CredentialVerification & {
    readonly id: string;
    readonly current: boolean;
  })[];
};

export type QuotaObservation = {
  readonly observedAt: string;
  readonly headroomPercent: number | null;
  readonly used: number | null;
  readonly limit: number | null;
  readonly measurement?: QuotaMeasurement;
};

export type HealthSignal = {
  readonly component: 'api' | 'state' | 'proxy' | 'upstream';
  readonly status: 'operational' | 'degraded' | 'unavailable' | 'unknown';
  readonly summary: string;
  readonly checkedAt: string;
};

export type SystemDiagnostics = {
  readonly current: HealthSignal[];
  readonly history: HealthSignal[];
};

export type ControlChange = {
  readonly id: number;
  readonly category: 'pin' | 'account' | 'credential' | 'quota-limit';
  readonly subject: string;
  readonly before: string | null;
  readonly after: string | null;
  readonly actor: string;
  readonly createdAt: string;
};

/** One Account the router weighed for an operation, and why it was or was not usable. */
export type RoutingReadinessCandidate = {
  readonly provider: ProviderName;
  readonly account: AccountName;
  readonly headroomPercent: number | null;
  /** The shared scope vocabulary: `ready`, or the first condition that blocks it. */
  readonly reason: ScopeReason;
};

export type RoutingReadiness = {
  readonly capability: Capability;
  readonly operation: Exclude<RoutingOperation, 'destroy'>;
  readonly ready: boolean;
  readonly blockedByAllowance: boolean;
  readonly pin: ProviderName | null;
  readonly candidate: {
    provider: ProviderName;
    account: AccountName;
    headroomPercent: number | null;
  } | null;
  readonly alternative: { provider: ProviderName; account: AccountName } | null;
  /**
   * Every supported Account for the operation with its reason; grouped by
   * reason code, never by parsing a message. Unsupported Providers are omitted.
   */
  readonly candidates: readonly RoutingReadinessCandidate[];
};

export type KeyAccountScope = { provider: ProviderName; account: AccountName };
export type GatewayOperation = 'search' | 'documentation';
export type SearchResult = {
  readonly kind: 'web' | 'documentation';
  readonly url?: string;
  readonly title?: string;
  readonly description?: string;
  readonly content?: string;
};
export type SearchResponse = {
  readonly requestId: string;
  readonly results: readonly SearchResult[];
};
export type FlowTemplate = 'r2' | GatewayOperation;
export type FlowPolicyState = {
  status: 'enabled' | 'disabled' | 'retired';
  reason?: string;
};
export type FlowDefinition = FlowPolicyState & {
  id: string;
  label: string;
  template?: FlowTemplate;
  provider?: ProviderName;
  capability?: Capability;
  service?: string;
  mode?: 'single-account' | 'balanced';
  issuer: 'provider' | 'control';
  credential: 'direct' | 'ai-inference-key' | 'oauth-grant';
  input: string[];
  permissions: string[];
  paths: Record<string, FlowPolicyState>;
  endpoint?: string;
};
export type FlowCatalog = { revision: number; flows: FlowDefinition[] };
export type R2Jurisdiction = 'default' | 'eu' | 'us' | 'fedramp';
export type R2KeyPermission = 'read' | 'read-write';
export type AccessKeyIssueRequest = {
  catalogId: string;
  label: string;
  expiresAt: string;
  permission?: R2KeyPermission;
} & (
  | { flowId: string; scope?: never }
  | {
      flowId?: never;
      scope:
        | {
            path: 'existing-bucket' | 'new-bucket';
            accountId: string;
            bucket: string;
            jurisdiction: R2Jurisdiction;
          }
        | { accounts: 'all' | string[] };
    }
);

export type AccessKeyAccount = { id: string; account: AccountName; canCreateBucket?: boolean };
export type AccessKeyIssuanceOptions = {
  definition: FlowDefinition;
  accounts: AccessKeyAccount[];
  flow?: ControlFlow;
  blocker?: string;
};

export type AccessKeyCreate = {
  label: string;
  expiresAt: string;
  flowId?: string;
  catalogId?: string;
} & (
  | {
      type: 'gateway';
      operation: GatewayOperation;
      accounts: KeyAccountScope[];
      allAccounts?: true;
    }
  | {
      type: 'r2';
      account: AccountName;
      bucket: string;
      jurisdiction: R2Jurisdiction;
      permission: R2KeyPermission;
      createBucket?: true;
    }
);

export type AccessKeySummary = AccessKeyCreate & {
  id: string;
  createdAt: string;
  revokedAt: string | null;
  policy?: FlowPolicyState;
  flowLabel?: string;
  revocation?: 'pending-provider' | 'failed-provider';
  service?: { provider: ProviderName; capability: Capability; name: string };
  connection?:
    | { type: 'gateway'; path: string }
    | { type: 'r2'; endpoint: string; accountId: string; accessKeyId: string; region: 'auto' };
};

export type AccessKeyIssued = {
  key: AccessKeySummary;
  runId?: string;
  rotation?: { previousKeyId: string; previousKeyRevoked: boolean };
  credentials:
    | { type: 'gateway'; token: string; path: string }
    | {
        type: 'r2';
        accountId: string;
        bucket: string;
        endpoint: string;
        accessKeyId: string;
        secretAccessKey: string;
        region: 'auto';
      };
};

export type R2BucketDetail = {
  endpoint: string;
  sections: { label: string; status: 'available' | 'unavailable'; data?: unknown }[];
};

type FlowAccount = KeyAccountScope & { accountId: string; unavailable?: boolean };

export type ControlFlow = {
  id: string;
  label: string;
  createdAt: string;
  catalogId?: string;
  flowLabel?: string;
  policy?: FlowPolicyState;
  service?: { provider: ProviderName; capability: Capability };
} & (
  | {
      template: 'r2';
      scope: FlowAccount & {
        provider: 'cloudflare';
        providerAccountId: string;
        bucket: string;
        jurisdiction: R2Jurisdiction;
      };
    }
  | {
      template: GatewayOperation;
      scope: { accounts: FlowAccount[]; allAccounts: boolean };
    }
);

export type FlowRun = {
  id: string;
  flow: string;
  kind?: 'key-issuance';
  revision: string;
  request: RoutingScope & { name: string };
  status: 'running' | 'completed' | 'failed' | 'rollback-pending' | 'rolled-back';
  createdAt: string;
  steps: readonly { stage: string; outcome: string; decisionId?: number }[];
  resource?: ProvisionResult;
  keyId?: string;
  pickupExpires?: string;
};

/**
 * Why one scope is ready, blocked or unmeasured. Overview and Analytics
 * share this vocabulary so the same condition reads the same everywhere.
 */
export const SCOPE_REASONS = [
  'ready',
  'low-allowance',
  'no-credentials',
  'collector-not-run',
  'collector-error',
  'no-verified-allowance',
  'stale-allowance',
  'allowance-exhausted',
  'outside-pin',
  'operation-unsupported',
  'free-allowance-guard',
  'no-data-in-range',
] as const;

export type ScopeReason = (typeof SCOPE_REASONS)[number];

/** The one-line judgement a scope row shows. */
export type ScopeStatus = 'ready' | 'blocked' | 'unmeasured';

/** Whether one routing operation can run for this scope, and why not. */
export type RouteEligibility = {
  readonly operation: RoutingOperation;
  readonly eligible: boolean;
  readonly reason: ScopeReason;
};

/** The last quota collector run, or null when it has never run. */
export type AnalyticsCollector = {
  readonly lastAttemptAt: string | null;
  readonly lastSuccessAt: string | null;
  readonly lastErrorAt: string | null;
  readonly lastError: string | null;
};

/** What the API knows about one scope beyond its quota numbers. */
export type AnalyticsCoverage = {
  readonly configured: boolean;
  readonly status: ScopeStatus;
  readonly reason: ScopeReason;
  /** The latest verified measurement, even when it falls outside the range. */
  readonly lastMeasuredAt: string | null;
  /** The latest recorded observation inside the range. */
  readonly lastSampleAt: string | null;
  readonly samplesInRange: number;
  readonly eligibility: readonly RouteEligibility[];
  /** Whether the allowance behind this row is fresh, stale or missing. */
  readonly freshness?: 'fresh' | 'stale' | 'missing';
  /** When the measured quota window resets, or null when there is none. */
  readonly resetAt?: string | null;
  /** The latest Provider/Control difference, when one was recorded. */
  readonly drift?: {
    readonly metric: string;
    readonly expected: number;
    readonly provider: number;
    readonly delta: number;
    readonly observedAt: string;
  };
};

/** Counts for the summary line; measured counts scopes with a sample in range. */
export type AnalyticsSummary = {
  readonly ready: number;
  readonly blocked: number;
  readonly unmeasured: number;
  readonly measured: number;
  readonly total: number;
};

export type AnalyticsReport = {
  from: string;
  to: string;
  collector: AnalyticsCollector | null;
  summary: AnalyticsSummary;
  /** Why the chart has no points, or null when it has at least one. */
  chartReason: ScopeReason | null;
  series: readonly {
    scope: QuotaReport;
    samples: readonly QuotaObservation[];
    coverage: AnalyticsCoverage;
  }[];
};

export type McpAccessLevel = 'read' | 'write' | 'full';
export type McpServiceScope = {
  provider: ProviderName;
  capability: Capability;
  fullAccounts: boolean;
  accountIds: string[];
};
export type McpServiceDirectory = {
  provider: ProviderName;
  capability: Capability;
  accounts: { id: string; label: string }[];
};
export type McpAuthorization = {
  id: string;
  clientId: string;
  clientName: string;
  subject: string;
  level: McpAccessLevel;
  services: McpServiceScope[];
  createdAt: string;
  revokedAt: string | null;
};

export * from './aws';
export * from './azure';
export * from './cloudflare';
export * from './context7';
export * from './firecrawl';
export * from './github';
export * from './google-cloud';
export * from './grafana-cloud';
export * from './mongodb-atlas';
export * from './neon';
export * from './oracle-cloud';
export * from './resend';
export * from './sentry';
export * from './supabase';
export * from './turso';
export * from './upstash';
export * from './vercel';
