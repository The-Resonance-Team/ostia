/**
 * The free beta: what a beta user sees, what limits apply, and the data
 * rights that come with a Workspace.
 *
 * The rules text lives here so the API and the dashboard describe the same
 * beta with the same words.
 */

export type BetaRule = {
  readonly id: string;
  readonly title: string;
  readonly body: string;
};

export const FREE_BETA_RULES: readonly BetaRule[] = [
  {
    id: 'free',
    title: 'Free while in beta',
    body: 'Ostia is free during the beta: no payment, no card. Pricing and paid plans are decided after the beta, from what the beta measures.',
  },
  {
    id: 'workspace',
    title: 'One Personal Workspace, one subdomain',
    body: 'Every beta user gets one Personal Workspace on its own subdomain, with an owner role. You can connect your own Provider accounts inside it.',
  },
  {
    id: 'invite',
    title: 'Invite or admin provisioning',
    body: 'The beta is invite-only. An admin invites your email or provisions your Workspace directly; there is no open sign-up.',
  },
  {
    id: 'fair-use',
    title: 'Fair use',
    body: 'Abuse limits apply per user and per Workspace for each operation. They are generous for one person and stop a runaway client or a leaked key; the current table is below.',
  },
  {
    id: 'data',
    title: 'Your data',
    body: 'Export your Workspace data at any time as JSON. Deleting the Workspace keeps it recoverable for the retention window, then purges it; Credential values are never part of the export.',
  },
  {
    id: 'sla',
    title: 'No SLA yet',
    body: 'The beta is best effort with a published draft SLO (99.5% admin-path availability, RPO 24h, RTO 4h). It is not a contractual SLA.',
  },
  {
    id: 'providers',
    title: 'Provider terms still apply',
    body: 'Connected Provider accounts stay under their own free-tier terms and allowances; Ostia routes within them and never upgrades them for you.',
  },
  {
    id: 'support',
    title: 'Support is best effort',
    body: 'Report a problem with your tenant subdomain and the x-request-id of the failing request; that id ties the report to the API logs. See docs/runbooks/beta-operations.md for the support flow.',
  },
];

/** One abuse-limit row: a fixed window per dimension. */
export type BetaAbuseLimit = {
  readonly operation: string;
  readonly user: { readonly limit: number; readonly windowSeconds: number };
  readonly workspace: { readonly limit: number; readonly windowSeconds: number };
};

export type BetaRetention = {
  readonly exportTtlSeconds: number;
  readonly deletionRetentionDays: number;
  readonly auditRetentionDays: number;
};

/** `GET /beta`: what the dashboard needs to describe the beta. */
export type BetaStatus = {
  readonly required: boolean;
  /** True when the signed-in user may manage invites and provision Workspaces. */
  readonly isPlatformAdmin: boolean;
  readonly inviteTtlSeconds: number;
  readonly rules: readonly BetaRule[];
  readonly abuseLimits: readonly BetaAbuseLimit[];
  readonly retention: BetaRetention;
};

export type BetaInvite = {
  readonly id: string;
  readonly email: string;
  readonly role: 'owner' | 'admin' | 'member';
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly acceptedAt: string | null;
  readonly acceptedWorkspaceId: string | null;
  readonly revokedAt: string | null;
};

/** The token is returned exactly once, when the invite is created. */
export type BetaInviteCreated = {
  readonly invite: BetaInvite;
  readonly token: string;
};

export type AccountExportSummary = {
  readonly id: string;
  readonly workspaceId: string;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly bytes: number;
  readonly checksum: string;
};

export type AccountDeletionState = {
  readonly workspaceId: string;
  readonly requestedAt: string;
  readonly purgeAfter: string;
  readonly cancelledAt: string | null;
  readonly completedAt: string | null;
  readonly reason: string | null;
  readonly active: boolean;
};
