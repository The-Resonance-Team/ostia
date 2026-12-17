import type { AccountName, InventoryMetadata } from './index';

/**
 * The Resend envelope state of one Account.
 *
 * Only the API key gates the connection; the envelope is a send-time
 * requirement, so a missing sender or recipient is reported at dispatch.
 */
export type ResendEnvelope = {
  readonly fromConfigured: boolean;
  readonly toConfigured: boolean;
  readonly subjectConfigured: boolean;
};

/** One Resend Account; the key is never echoed. */
export type ResendAccountSummary = {
  readonly account: AccountName;
  readonly configured: boolean;
  readonly envelope: ResendEnvelope;
};

/** The Resend connection state across Accounts. */
export type ResendConnectionReport = {
  readonly configured: boolean;
  readonly accounts: readonly ResendAccountSummary[];
  readonly checkedAt: string;
};

/** Connect one Account: the API key plus an optional send envelope. */
export type ResendConnectRequest = {
  readonly account: AccountName;
  readonly apiKey: string;
  readonly from?: string;
  readonly to?: string;
  readonly subject?: string;
};

/** `GET /usage` as Resend answers it: one entry per window. */
export type ResendUsage = {
  readonly emails?: Readonly<
    Record<string, { readonly limit?: number; readonly used?: number; readonly resets_at?: string }>
  >;
};

/** One measured Resend window; both the daily and monthly windows are charged. */
export type ResendUsageMetric = {
  readonly metric: 'email-daily' | 'email-monthly';
  readonly limit: number;
  readonly used: number;
  readonly remaining: number;
  readonly headroomPercent: number;
  readonly windowEndsAt: string;
};

/**
 * The Resend usage measurement. `measured: false` means a window was
 * unreadable or did not verify the free limits; no metric is then trusted.
 */
export type ResendUsageReport = {
  readonly account: AccountName;
  readonly measured: boolean;
  readonly metrics: readonly ResendUsageMetric[];
  /** The lowest window headroom; null when unmeasured. */
  readonly headroomPercent: number | null;
  readonly reason?: string;
  readonly collectedAt: string;
};

/** One Resend sending domain. */
export type ResendDomain = {
  readonly id: string;
  readonly name: string;
  readonly status?: string;
  readonly region?: string;
  readonly sending?: string;
  readonly receiving?: string;
  readonly metadata?: Readonly<Record<string, InventoryMetadata>>;
};

/** The domains read for one Account. */
export type ResendDomainReport = {
  readonly account: AccountName;
  readonly domains: readonly ResendDomain[];
  readonly warnings: readonly string[];
};

/** Send one email through an Account's key and envelope. */
export type ResendEmailRequest = {
  readonly account?: AccountName;
  readonly message: string;
};

/** One accepted email; the delivery id is Resend's email id. */
export type ResendEmailResult = {
  readonly account: AccountName;
  readonly delivery: string;
};

/** The one operation the balanced email grant serves. */
export type ResendOperation = 'send-email';

/** What one operation accepts and answers; the gateway validates against it. */
export type ResendOperationContract = {
  readonly operation: ResendOperation;
  readonly request: readonly string[];
  readonly response: readonly string[];
};

/** Whether a Flow may issue or dispatch, and why it may not. */
export type ResendFlowGate = {
  readonly flow: string;
  readonly status: 'enabled' | 'disabled' | 'retired';
  readonly reason?: string;
};
