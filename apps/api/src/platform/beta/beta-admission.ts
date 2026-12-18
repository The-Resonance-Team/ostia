import { randomUUID } from 'node:crypto';
import type { PlatformConfig } from '../platform-config';
import type { SqlDatabase } from '../database';
import { hashToken, newOpaqueToken } from '../identity/session-token';
import type {
  MembershipRole,
  OnboardedWorkspace,
  OnboardingIdentity,
  WorkspaceStore,
} from '../workspaces/workspace-store';

/** The identity is not invited (or the invite is spent): beta is closed to it. */
export class BetaAccessRequiredError extends Error {
  constructor() {
    super('Ostia is in a free beta: access is by invite or admin provisioning');
    this.name = 'BetaAccessRequiredError';
  }
}

/** A live invite already exists for that address; revoke it first. */
export class BetaInviteExistsError extends Error {
  constructor(email: string) {
    super(`An open invite already exists for ${email}`);
    this.name = 'BetaInviteExistsError';
  }
}

/** An invite token was supplied but is unknown, expired or revoked. */
export class BetaInviteInvalidError extends Error {
  constructor() {
    super('The beta invite is invalid, expired or already used');
    this.name = 'BetaInviteInvalidError';
  }
}

/** The beta administration surface has no configured token. */
export class BetaAdminDisabledError extends Error {
  constructor() {
    super('Beta administration is not configured');
    this.name = 'BetaAdminDisabledError';
  }
}

export type BetaInvite = {
  readonly id: string;
  readonly email: string;
  readonly role: MembershipRole;
  readonly invitedBy: string;
  readonly note: string | null;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly acceptedAt: string | null;
  readonly acceptedWorkspaceId: string | null;
  readonly revokedAt: string | null;
};

type InviteRow = {
  id: string;
  email: string;
  role: MembershipRole;
  invited_by: string;
  note: string | null;
  created_at: unknown;
  expires_at: unknown;
  accepted_at: unknown;
  accepted_workspace_id: string | null;
  revoked_at: unknown;
};

const INVITE_COLUMNS = `id, email, role, invited_by, note, created_at, expires_at,
  accepted_at, accepted_workspace_id, revoked_at`;

const DEFAULT_INVITE_TTL_SECONDS = 7 * 24 * 60 * 60;

function iso(value: unknown): string {
  return new Date(String(value)).toISOString();
}

function isoOrNull(value: unknown): string | null {
  return value === null || value === undefined ? null : iso(value);
}

function invite(row: InviteRow): BetaInvite {
  return {
    id: row.id,
    email: row.email,
    role: row.role,
    invitedBy: row.invited_by,
    note: row.note,
    createdAt: iso(row.created_at),
    expiresAt: iso(row.expires_at),
    acceptedAt: isoOrNull(row.accepted_at),
    acceptedWorkspaceId: row.accepted_workspace_id,
    revokedAt: isoOrNull(row.revoked_at),
  };
}

function normalizeEmail(email: string): string {
  const normalized = email.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/u.test(normalized)) {
    throw new BetaInviteInvalidError();
  }
  return normalized;
}

/**
 * Beta admission: an email-bound invite, redeemed on the identity's first
 * sign-in, or an administrator provisioning the identity directly.
 *
 * The invite token is a bearer secret shown once; the row keeps its SHA-256.
 * Consumption is a guarded update, so one invite admits one identity even
 * when two callbacks race, and the Workspace onboarding stays idempotent per
 * identity.
 */
export class BetaAdmission {
  constructor(
    private readonly db: SqlDatabase,
    private readonly workspaces: WorkspaceStore,
    private readonly config: PlatformConfig,
  ) {}

  async createInvite(input: {
    email: string;
    role?: MembershipRole;
    note?: string;
    invitedBy: string;
    expiresInSeconds?: number;
  }): Promise<{ invite: BetaInvite; token: string }> {
    const email = normalizeEmail(input.email);
    const token = newOpaqueToken('ostia_beta_');
    const ttl = input.expiresInSeconds ?? DEFAULT_INVITE_TTL_SECONDS;
    // An expired invite is dead but still occupies the one-live-invite index
    // (the predicate cannot call now()). Retire it first so a new cohort can
    // invite the same address without a manual revoke.
    await this.db.query(
      `UPDATE beta_invites SET revoked_at = now()
        WHERE lower(email) = lower($1) AND accepted_at IS NULL AND revoked_at IS NULL
          AND expires_at <= now()`,
      [email],
    );
    let rows: InviteRow[];
    try {
      rows = await this.db.query<InviteRow>(
        `INSERT INTO beta_invites
           (id, email, role, token_hash, invited_by, note, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, now() + make_interval(secs => $7))
         RETURNING ${INVITE_COLUMNS}`,
        [
          randomUUID(),
          email,
          input.role ?? 'owner',
          hashToken(token),
          input.invitedBy,
          input.note ?? null,
          ttl,
        ],
      );
    } catch (error) {
      // Bun's SQL driver reports the PostgreSQL SQLSTATE as errno (a raw
      // driver may use code), so accept either.
      const failure = error as { code?: string; errno?: string };
      if (failure.code === '23505' || failure.errno === '23505') {
        throw new BetaInviteExistsError(email);
      }
      throw error;
    }
    return { invite: invite(rows[0]!), token };
  }

  async listInvites(): Promise<BetaInvite[]> {
    const rows = await this.db.query<InviteRow>(
      `SELECT ${INVITE_COLUMNS} FROM beta_invites ORDER BY created_at DESC`,
    );
    return rows.map(invite);
  }

  async revokeInvite(id: string, _actor: string): Promise<BetaInvite> {
    const rows = await this.db.query<InviteRow>(
      `UPDATE beta_invites
          SET revoked_at = now()
        WHERE id = $1 AND accepted_at IS NULL AND revoked_at IS NULL
        RETURNING ${INVITE_COLUMNS}`,
      [id],
    );
    if (!rows[0]) throw new BetaInviteInvalidError();
    return invite(rows[0]);
  }

  /** Metadata for the sign-in screen; the token itself is not returned. */
  async describeInvite(token: string): Promise<{
    id: string;
    email: string;
    role: MembershipRole;
    expiresAt: string;
  }> {
    const rows = await this.db.query<InviteRow>(
      `SELECT ${INVITE_COLUMNS} FROM beta_invites
        WHERE token_hash = $1 AND accepted_at IS NULL AND revoked_at IS NULL
          AND expires_at > now()`,
      [hashToken(token)],
    );
    const row = rows[0];
    if (!row) throw new BetaInviteInvalidError();
    return { id: row.id, email: row.email, role: row.role, expiresAt: iso(row.expires_at) };
  }

  /**
   * Admits an identity from a named invite (the sign-in that started from the
   * invite link) or from the open invite for its email.
   *
   * Returns undefined when no invite matches, so the caller decides whether
   * that is a sign-in refusal.
   */
  async admitIdentity(input: {
    identity: OnboardingIdentity;
    inviteId?: string;
    workspaceName?: string;
  }): Promise<{ userId: string; workspaceId: string; inviteId: string } | undefined> {
    const rows = input.inviteId
      ? await this.db.query<InviteRow>(
          `SELECT ${INVITE_COLUMNS} FROM beta_invites
            WHERE id = $1 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now()`,
          [input.inviteId],
        )
      : await this.db.query<InviteRow>(
          `SELECT ${INVITE_COLUMNS} FROM beta_invites
            WHERE lower(email) = lower($1) AND accepted_at IS NULL AND revoked_at IS NULL
              AND expires_at > now()
            ORDER BY created_at
            LIMIT 1`,
          [input.identity.email],
        );
    const found = rows[0];
    if (!found) return undefined;
    if (found.email.toLowerCase() !== input.identity.email.trim().toLowerCase()) {
      throw new BetaInviteInvalidError();
    }
    const onboarded = await this.workspaces.onboard({
      identity: input.identity,
      workspaceName: input.workspaceName ?? 'Personal Workspace',
    });
    await this.db.query(
      `UPDATE beta_invites
          SET accepted_at = now(), accepted_by = $2, accepted_workspace_id = $3
        WHERE id = $1 AND accepted_at IS NULL AND revoked_at IS NULL`,
      [found.id, onboarded.userId, onboarded.workspaceId],
    );
    return {
      userId: onboarded.userId,
      workspaceId: onboarded.workspaceId,
      inviteId: found.id,
    };
  }

  /** Admin provisioning: create the identity's Personal Workspace directly. */
  async provision(input: {
    identity: OnboardingIdentity;
    workspaceName: string;
    slug?: string;
  }): Promise<OnboardedWorkspace> {
    return await this.workspaces.onboard({
      identity: input.identity,
      workspaceName: input.workspaceName,
      ...(input.slug ? { slug: input.slug } : {}),
    });
  }

  /** The invite named by a sign-in link, stored on its identity session. */
  async inviteForSignIn(
    token: string,
  ): Promise<{ id: string; email: string; role: MembershipRole; expiresAt: string }> {
    return await this.describeInvite(token);
  }

  /** Whether the administration surface is configured at all. */
  adminEnabled(): boolean {
    return (this.config.betaAdminToken ?? '') !== '';
  }
}
