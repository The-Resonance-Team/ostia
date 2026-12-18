import { randomUUID } from 'node:crypto';
import type { BetaGate } from '../beta/beta-admission';
import type { Queryable, SqlDatabase } from '../database';
import { InvalidSlugError, provisionableSlug, SlugTakenError } from './slug';

export type MembershipRole = 'owner' | 'admin' | 'member';

export type OnboardingIdentity = {
  readonly issuer: string;
  readonly subject: string;
  readonly email: string;
  readonly displayName?: string;
};

export type OnboardInput = {
  readonly identity: OnboardingIdentity;
  readonly workspaceName: string;
  /** Explicit slug; the Workspace name is normalized when omitted. */
  readonly slug?: string;
  /**
   * Beta admission token. Required while the beta is invite-only unless the
   * identity's email is a platform admin (admin provisioning).
   */
  readonly betaInviteToken?: string;
};

export type OnboardedWorkspace = {
  readonly workspaceId: string;
  readonly slug: string;
  readonly name: string;
  readonly host: string;
  readonly userId: string;
  readonly role: MembershipRole;
  /** False when idempotent onboarding found the existing Workspace. */
  readonly created: boolean;
};

/** The signed-in email already belongs to a different identity. */
export class IdentityEmailConflictError extends Error {
  constructor(readonly email: string) {
    super('That email address is already bound to another identity');
    this.name = 'IdentityEmailConflictError';
  }
}

type MembershipRow = {
  workspace_id: string;
  role: MembershipRole;
  slug: string;
  name: string;
  host: string;
};

/**
 * Workspace ownership: idempotent onboarding, host resolution and membership.
 *
 * Onboarding is one transaction with a per-identity advisory lock, so a
 * repeated or concurrent call returns the same Workspace instead of a
 * duplicate; the slug unique index is the final guard. Every lookup that
 * touches tenant tables runs with app.workspace_id (or app.user_id for the
 * caller's own memberships) so row-level security applies.
 */
export class WorkspaceStore {
  constructor(
    private readonly db: SqlDatabase,
    private readonly baseDomain: string,
    private readonly beta?: BetaGate,
  ) {}

  async onboard(input: OnboardInput): Promise<OnboardedWorkspace> {
    const { identity } = input;
    const name = input.workspaceName.trim();
    if (name === '') throw new InvalidSlugError('A Workspace needs a name');
    if (this.baseDomain === '') throw new Error('OSTIA_BASE_DOMAIN is not configured');
    return await this.db.transaction(async (db) => {
      // One onboarding at a time per identity: the second concurrent call
      // waits, then sees the Workspace the first one created.
      await db.query('select pg_advisory_xact_lock(hashtext($1))', [
        `workspace.onboard:${identity.issuer}:${identity.subject}`,
      ]);
      const userId = await this.mapUser(db, identity);
      await db.query('select set_config($1, $2, true)', ['app.user_id', userId]);
      const existing = await db.query<MembershipRow>(
        `SELECT m.workspace_id, m.role, w.slug, w.name, d.host
           FROM workspace_memberships m
           JOIN workspaces w ON w.id = m.workspace_id
           JOIN workspace_domains d ON d.workspace_id = w.id AND d.kind = 'subdomain'
          WHERE m.user_id = $1
          ORDER BY m.created_at, w.id
          LIMIT 1`,
        [userId],
      );
      const found = existing[0];
      if (found) {
        return {
          workspaceId: found.workspace_id,
          slug: found.slug,
          name: found.name,
          host: found.host,
          userId,
          role: found.role,
          created: false,
        };
      }
      // Beta admission runs before the Workspace is created, inside the same
      // transaction: a refused identity consumes no invite, and the user row
      // mapUser may have inserted above rolls back with the transaction.
      const admission = await this.beta?.admit(db, {
        email: identity.email,
        inviteToken: input.betaInviteToken,
      });
      const slug = provisionableSlug(input.slug ?? name);
      const workspaceId = randomUUID();
      const inserted = await db.query<{ id: string }>(
        `INSERT INTO workspaces (id, slug, name) VALUES ($1, $2, $3)
         ON CONFLICT (slug) DO NOTHING
         RETURNING id`,
        [workspaceId, slug, name],
      );
      if (!inserted[0]) throw new SlugTakenError(slug);
      await db.query('select set_config($1, $2, true)', ['app.workspace_id', workspaceId]);
      await db.query(
        `INSERT INTO workspace_memberships (workspace_id, user_id, role)
         VALUES ($1, $2, 'owner')`,
        [workspaceId, userId],
      );
      const host = `${slug}.${this.baseDomain}`;
      await db.query(
        `INSERT INTO workspace_domains (host, workspace_id, kind)
         VALUES ($1, $2, 'subdomain')`,
        [host, workspaceId],
      );
      if (admission?.inviteId) await this.beta?.consume(db, admission.inviteId, workspaceId);
      await db.query(
        `INSERT INTO audit_events (workspace_id, actor_kind, actor_id, action, subject, metadata)
         VALUES ($1, 'operator_user', $2, 'workspace.onboard', $3, $4::jsonb)`,
        [
          workspaceId,
          userId,
          slug,
          {
            slug,
            host,
            admission: admission?.kind ?? 'ungated',
            ...(admission?.inviteId ? { inviteId: admission.inviteId } : {}),
          },
        ],
      );
      return { workspaceId, slug, name, host, userId, role: 'owner' as const, created: true };
    });
  }

  /**
   * Maps an external identity to one local user.
   *
   * The email is unique across users, so a second identity claiming a known
   * address is a typed conflict rather than a raw unique-index error.
   */
  private async mapUser(db: Queryable, identity: OnboardingIdentity): Promise<string> {
    const existing = await db.query<{ id: string }>(
      'SELECT id FROM users WHERE identity_issuer = $1 AND identity_subject = $2',
      [identity.issuer, identity.subject],
    );
    const current = existing[0]?.id;
    const owner = await db.query<{ id: string }>(
      'SELECT id FROM users WHERE lower(email) = lower($1) AND ($2::uuid IS NULL OR id <> $2::uuid)',
      [identity.email, current ?? null],
    );
    if (owner.length > 0) throw new IdentityEmailConflictError(identity.email);
    if (current) {
      await db.query(
        `UPDATE users
            SET email = $1, display_name = coalesce($2, display_name), updated_at = now()
          WHERE id = $3`,
        [identity.email, identity.displayName ?? null, current],
      );
      return current;
    }
    try {
      const inserted = await db.query<{ id: string }>(
        `INSERT INTO users (id, identity_issuer, identity_subject, email, display_name)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id`,
        [
          randomUUID(),
          identity.issuer,
          identity.subject,
          identity.email,
          identity.displayName ?? null,
        ],
      );
      return inserted[0]!.id;
    } catch (error) {
      if ((error as { code?: string }).code === '23505') {
        throw new IdentityEmailConflictError(identity.email);
      }
      throw error;
    }
  }

  /** host -> Workspace, the routing step that runs before any tenant query. */
  async resolveHost(host: string): Promise<{ workspaceId: string; slug: string } | undefined> {
    const rows = await this.db.query<{ workspace_id: string; slug: string }>(
      `SELECT d.workspace_id, w.slug
         FROM workspace_domains d
         JOIN workspaces w ON w.id = d.workspace_id
        WHERE d.host = $1`,
      [host],
    );
    const row = rows[0];
    return row ? { workspaceId: row.workspace_id, slug: row.slug } : undefined;
  }

  async membership(
    userId: string,
    workspaceId: string,
  ): Promise<{ role: MembershipRole } | undefined> {
    return await this.db.withWorkspace(workspaceId, async (db) => {
      const rows = await db.query<{ role: MembershipRole }>(
        'SELECT role FROM workspace_memberships WHERE workspace_id = $1 AND user_id = $2',
        [workspaceId, userId],
      );
      return rows[0];
    });
  }

  /** Every Workspace the user belongs to, through the app.user_id policy. */
  async listForUser(userId: string): Promise<OnboardedWorkspace[]> {
    return await this.db.transaction(async (db) => {
      await db.query('select set_config($1, $2, true)', ['app.user_id', userId]);
      const rows = await db.query<MembershipRow>(
        `SELECT m.workspace_id, m.role, w.slug, w.name, d.host
           FROM workspace_memberships m
           JOIN workspaces w ON w.id = m.workspace_id
           JOIN workspace_domains d ON d.workspace_id = w.id AND d.kind = 'subdomain'
          WHERE m.user_id = $1
          ORDER BY m.created_at, w.id`,
        [userId],
      );
      return rows.map((row) => ({
        workspaceId: row.workspace_id,
        slug: row.slug,
        name: row.name,
        host: row.host,
        userId,
        role: row.role,
        created: false,
      }));
    });
  }

  async byId(workspaceId: string): Promise<{ id: string; slug: string; name: string } | undefined> {
    const rows = await this.db.query<{ id: string; slug: string; name: string }>(
      'SELECT id, slug, name FROM workspaces WHERE id = $1',
      [workspaceId],
    );
    return rows[0];
  }

  /** The signed-in user's email, for platform-admin checks. */
  async emailOf(userId: string): Promise<string | undefined> {
    const rows = await this.db.query<{ email: string }>('SELECT email FROM users WHERE id = $1', [
      userId,
    ]);
    return rows[0]?.email;
  }

  async hostFor(workspaceId: string): Promise<string | undefined> {
    const rows = await this.db.query<{ host: string }>(
      `SELECT host FROM workspace_domains
        WHERE workspace_id = $1 AND kind = 'subdomain'
        ORDER BY created_at
        LIMIT 1`,
      [workspaceId],
    );
    return rows[0]?.host;
  }
}
