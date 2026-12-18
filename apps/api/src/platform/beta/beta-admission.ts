import { randomUUID } from 'node:crypto';
import type { Queryable, SqlDatabase } from '../database';
import { asIso, asIsoOrNull } from '../database-values';
import { hashToken, newOpaqueToken } from '../identity/session-token';

/**
 * Beta admission: who may become a Workspace user while the product is in
 * free beta.
 *
 * The beta is not open sign-up. An identity is admitted when its email has a
 * live invite, or when the email belongs to a platform admin (admin
 * provisioning). The invite token is a one-time secret: only its SHA-256 is
 * stored, and consuming it is idempotent inside the onboarding transaction.
 */
export type BetaAdmissionMode = 'open' | 'invite';

export type BetaAdmissionConfig = {
  readonly mode: BetaAdmissionMode;
  /** Lowercased emails allowed to provision and manage invites. */
  readonly platformAdmins: readonly string[];
  readonly inviteTtlSeconds: number;
};

export const DEFAULT_BETA_INVITE_TTL_SECONDS = 14 * 24 * 60 * 60;

export function betaAdmissionConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
): BetaAdmissionConfig {
  return {
    mode: env.OSTIA_BETA_ADMISSION === 'open' ? 'open' : 'invite',
    platformAdmins: (env.OSTIA_PLATFORM_ADMINS ?? '')
      .split(',')
      .map((email) => email.trim().toLowerCase())
      .filter((email) => email !== ''),
    inviteTtlSeconds: positiveInt(
      env.OSTIA_BETA_INVITE_TTL_SECONDS,
      DEFAULT_BETA_INVITE_TTL_SECONDS,
    ),
  };
}

function positiveInt(value: string | undefined, fallback: number): number {
  if (value === undefined || value === '') return fallback;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

/** The identity is not admitted to the beta. */
export class BetaAdmissionRequiredError extends Error {
  constructor(readonly email: string) {
    super('The beta is invite-only: redeem an invite or ask an admin to provision you');
    this.name = 'BetaAdmissionRequiredError';
  }
}

/** The invite does not exist, was already used or revoked, expired, or is for another email. */
export class InvalidBetaInviteError extends Error {
  constructor() {
    super('The invite is invalid, expired or already used');
    this.name = 'InvalidBetaInviteError';
  }
}

export type BetaInviteRole = 'owner' | 'admin' | 'member';

export type BetaInviteSummary = {
  readonly id: string;
  readonly email: string;
  readonly role: BetaInviteRole;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly acceptedAt: string | null;
  readonly acceptedWorkspaceId: string | null;
  readonly revokedAt: string | null;
};

export type BetaAdmissionResult = {
  readonly kind: 'open' | 'admin' | 'invite';
  readonly inviteId?: string;
};

/**
 * The onboarding gate.
 *
 * `admit` runs inside the onboarding transaction, so a failed onboarding
 * never consumes an invite; `consume` marks it accepted in the same
 * transaction that created the Workspace.
 */
export interface BetaGate {
  admit(
    db: Queryable,
    input: { email: string; inviteToken?: string },
  ): Promise<BetaAdmissionResult>;
  consume(db: Queryable, inviteId: string, workspaceId: string): Promise<void>;
}

export class BetaAdmission implements BetaGate {
  constructor(
    private readonly db: SqlDatabase,
    private readonly config: BetaAdmissionConfig,
  ) {}

  get required(): boolean {
    return this.config.mode !== 'open';
  }

  get mode(): BetaAdmissionMode {
    return this.config.mode;
  }

  get inviteTtlSeconds(): number {
    return this.config.inviteTtlSeconds;
  }

  isPlatformAdmin(email: string): boolean {
    return this.config.platformAdmins.includes(email.trim().toLowerCase());
  }

  /** Runs inside the caller's onboarding transaction. */
  async admit(
    db: Queryable,
    input: { email: string; inviteToken?: string },
  ): Promise<BetaAdmissionResult> {
    const email = input.email.trim().toLowerCase();
    if (!this.required) return { kind: 'open' };
    if (this.isPlatformAdmin(email)) return { kind: 'admin' };
    if (!input.inviteToken) throw new BetaAdmissionRequiredError(email);
    const rows = await db.query<{ id: string; email: string }>(
      `SELECT id, email FROM beta_invites
        WHERE token_hash = $1
          AND accepted_at IS NULL
          AND revoked_at IS NULL
          AND expires_at > now()
        FOR UPDATE`,
      [hashToken(input.inviteToken)],
    );
    const invite = rows[0];
    if (!invite || invite.email.trim().toLowerCase() !== email) throw new InvalidBetaInviteError();
    return { kind: 'invite', inviteId: invite.id };
  }

  /** Marks the invite accepted; called in the transaction that created the Workspace. */
  async consume(db: Queryable, inviteId: string, workspaceId: string): Promise<void> {
    await db.query(
      `UPDATE beta_invites
          SET accepted_at = now(), accepted_workspace_id = $2
        WHERE id = $1 AND accepted_at IS NULL AND revoked_at IS NULL`,
      [inviteId, workspaceId],
    );
  }

  /** Creates one invite and returns its token exactly once. */
  async invite(input: {
    email: string;
    role?: BetaInviteRole;
    invitedBy: string;
    now?: number;
  }): Promise<{ invite: BetaInviteSummary; token: string }> {
    const email = input.email.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+$/u.test(email)) throw new Error('An invite needs a valid email');
    const id = randomUUID();
    const token = newOpaqueToken('ostia_beta_');
    const now = input.now ?? Date.now();
    const expiresAt = new Date(now + this.config.inviteTtlSeconds * 1000).toISOString();
    const rows = await this.db.query<InviteRow>(
      `INSERT INTO beta_invites (id, email, role, token_hash, invited_by, created_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING ${INVITE_COLUMNS}`,
      [
        id,
        email,
        input.role ?? 'owner',
        hashToken(token),
        input.invitedBy,
        new Date(now).toISOString(),
        expiresAt,
      ],
    );
    return { invite: inviteSummary(rows[0]!), token };
  }

  async list(): Promise<BetaInviteSummary[]> {
    const rows = await this.db.query<InviteRow>(
      `SELECT ${INVITE_COLUMNS} FROM beta_invites ORDER BY created_at DESC, id`,
    );
    return rows.map(inviteSummary);
  }

  /** Revokes a live invite; an already accepted or revoked invite is unchanged. */
  async revoke(id: string): Promise<boolean> {
    const rows = await this.db.query<{ id: string }>(
      `UPDATE beta_invites SET revoked_at = now()
        WHERE id = $1 AND accepted_at IS NULL AND revoked_at IS NULL
        RETURNING id`,
      [id],
    );
    return rows.length > 0;
  }
}

const INVITE_COLUMNS =
  'id, email, role, created_at, expires_at, accepted_at, accepted_workspace_id, revoked_at';

type InviteRow = {
  id: string;
  email: string;
  role: BetaInviteRole;
  created_at: unknown;
  expires_at: unknown;
  accepted_at: unknown;
  accepted_workspace_id: string | null;
  revoked_at: unknown;
};

function inviteSummary(row: InviteRow): BetaInviteSummary {
  return {
    id: row.id,
    email: row.email,
    role: row.role,
    createdAt: asIso(row.created_at),
    expiresAt: asIso(row.expires_at),
    acceptedAt: asIsoOrNull(row.accepted_at),
    acceptedWorkspaceId: row.accepted_workspace_id,
    revokedAt: asIsoOrNull(row.revoked_at),
  };
}
