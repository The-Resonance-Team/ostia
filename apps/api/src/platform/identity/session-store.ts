import { randomUUID } from 'node:crypto';
import type { SqlDatabase } from '../database';
import { hashToken, newOpaqueToken } from './session-token';

export type IdentitySessionRecord = {
  readonly id: string;
  readonly returnTo?: string;
  readonly stateHash: string;
  /** The beta invite that started this sign-in, when it did. */
  readonly inviteId?: string;
};

export type SessionRecord = {
  readonly id: string;
  readonly userId: string;
  readonly workspaceId: string;
  readonly host: string;
};

type IdentityRow = {
  id: string;
  return_to: string | null;
  state_hash: string;
  invite_id: string | null;
};
type SessionRow = { id: string; user_id: string; workspace_id: string; host: string };

/**
 * Operator identity sessions (apex), single-use handoff codes, and host-scoped
 * tenant sessions.
 *
 * Only token hashes are stored. A tenant row is read and written inside its
 * Workspace context, so a session or code for Workspace A is invisible from
 * Workspace B even before the host comparison.
 */
export class SessionStore {
  constructor(private readonly db: SqlDatabase) {}

  async createIdentitySession(input: {
    state: string;
    returnTo?: string;
    inviteId?: string;
    ttlSeconds: number;
  }): Promise<{ id: string; token: string }> {
    const id = randomUUID();
    const token = newOpaqueToken('ostia_id_');
    await this.db.query(
      `INSERT INTO identity_sessions (id, token_hash, state_hash, return_to, invite_id, expires_at)
       VALUES ($1, $2, $3, $4, $5, now() + make_interval(secs => $6))`,
      [
        id,
        hashToken(token),
        hashToken(input.state),
        input.returnTo ?? null,
        input.inviteId ?? null,
        input.ttlSeconds,
      ],
    );
    return { id, token };
  }

  async findIdentitySession(token: string): Promise<IdentitySessionRecord | undefined> {
    const rows = await this.db.query<IdentityRow>(
      `SELECT id, return_to, state_hash, invite_id FROM identity_sessions
        WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > now()`,
      [hashToken(token)],
    );
    const row = rows[0];
    return row
      ? {
          id: row.id,
          returnTo: row.return_to ?? undefined,
          stateHash: row.state_hash,
          inviteId: row.invite_id ?? undefined,
        }
      : undefined;
  }

  async revokeIdentitySession(id: string): Promise<void> {
    await this.db.query(
      'UPDATE identity_sessions SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL',
      [id],
    );
  }

  async createHandoffCode(input: {
    workspaceId: string;
    userId: string;
    host: string;
    identitySessionId: string;
    returnPath?: string;
    ttlSeconds: number;
  }): Promise<string> {
    const code = newOpaqueToken('ostia_ho_');
    await this.db.withWorkspace(input.workspaceId, async (db) => {
      await db.query(
        `INSERT INTO auth_handoff_codes
           (code_hash, workspace_id, user_id, host, identity_session_id, return_path, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, now() + make_interval(secs => $7))`,
        [
          hashToken(code),
          input.workspaceId,
          input.userId,
          input.host,
          input.identitySessionId,
          input.returnPath ?? '/',
          input.ttlSeconds,
        ],
      );
    });
    return code;
  }

  /**
   * Consumes a handoff code exactly once.
   *
   * The update carries the Workspace and host the request resolved to, so a
   * code minted for another Workspace matches no row: a callback can never
   * cross tenants, even with a stolen code.
   */
  async consumeHandoffCode(input: {
    code: string;
    workspaceId: string;
    host: string;
  }): Promise<{ userId: string; returnPath: string } | undefined> {
    return await this.db.withWorkspace(input.workspaceId, async (db) => {
      const rows = await db.query<{ user_id: string; return_path: string }>(
        `UPDATE auth_handoff_codes
            SET consumed_at = now()
          WHERE code_hash = $1
            AND workspace_id = $2
            AND host = $3
            AND consumed_at IS NULL
            AND expires_at > now()
          RETURNING user_id, return_path`,
        [hashToken(input.code), input.workspaceId, input.host],
      );
      const row = rows[0];
      return row ? { userId: row.user_id, returnPath: row.return_path } : undefined;
    });
  }

  async createSession(input: {
    workspaceId: string;
    userId: string;
    host: string;
    ttlSeconds: number;
  }): Promise<{ token: string; session: SessionRecord }> {
    const id = randomUUID();
    const token = newOpaqueToken('ostia_s_');
    const session: SessionRecord = {
      id,
      userId: input.userId,
      workspaceId: input.workspaceId,
      host: input.host,
    };
    await this.db.withWorkspace(input.workspaceId, async (db) => {
      await db.query(
        `INSERT INTO sessions (id, token_hash, workspace_id, user_id, host, expires_at)
         VALUES ($1, $2, $3, $4, $5, now() + make_interval(secs => $6))`,
        [id, hashToken(token), input.workspaceId, input.userId, input.host, input.ttlSeconds],
      );
    });
    return { token, session };
  }

  /** A live session for this exact host and Workspace, or undefined. */
  async findSession(input: {
    token: string;
    workspaceId: string;
    host: string;
  }): Promise<SessionRecord | undefined> {
    return await this.db.withWorkspace(input.workspaceId, async (db) => {
      const rows = await db.query<SessionRow>(
        `SELECT id, user_id, workspace_id, host FROM sessions
          WHERE token_hash = $1
            AND workspace_id = $2
            AND host = $3
            AND revoked_at IS NULL
            AND expires_at > now()`,
        [hashToken(input.token), input.workspaceId, input.host],
      );
      const row = rows[0];
      return row
        ? { id: row.id, userId: row.user_id, workspaceId: row.workspace_id, host: row.host }
        : undefined;
    });
  }

  async revokeSession(input: { token: string; workspaceId: string }): Promise<void> {
    await this.db.withWorkspace(input.workspaceId, async (db) => {
      await db.query(
        `UPDATE sessions SET revoked_at = now()
          WHERE token_hash = $1 AND workspace_id = $2 AND revoked_at IS NULL`,
        [hashToken(input.token), input.workspaceId],
      );
    });
  }
}
