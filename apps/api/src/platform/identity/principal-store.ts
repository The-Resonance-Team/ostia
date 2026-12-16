import { randomUUID } from 'node:crypto';
import type { SqlDatabase } from '../database';
import { hashToken, newOpaqueToken } from './session-token';

/**
 * The non-browser principals: gateway keys and MCP OAuth grants.
 *
 * Both are bearer tokens stored hashed and scoped to one Workspace. Lookups
 * run in the host Workspace context, so a token minted for Workspace A is
 * simply absent when presented at host B.
 */
export class PrincipalStore {
  constructor(private readonly db: SqlDatabase) {}

  async createGatewayKey(input: {
    workspaceId: string;
    label: string;
    scopes?: readonly string[];
  }): Promise<{ id: string; token: string }> {
    const id = randomUUID();
    const token = newOpaqueToken('ostia_gk_');
    await this.db.withWorkspace(input.workspaceId, async (db) => {
      await db.query(
        `INSERT INTO gateway_keys (id, workspace_id, key_hash, label, scopes)
         VALUES ($1, $2, $3, $4, $5)`,
        [id, input.workspaceId, hashToken(token), input.label, input.scopes ?? []],
      );
    });
    return { id, token };
  }

  async findGatewayKey(input: {
    token: string;
    workspaceId: string;
  }): Promise<{ id: string; scopes: string[] } | undefined> {
    return await this.db.withWorkspace(input.workspaceId, async (db) => {
      const rows = await db.query<{ id: string; scopes: string[] }>(
        `SELECT id, scopes FROM gateway_keys
          WHERE key_hash = $1 AND workspace_id = $2 AND revoked_at IS NULL`,
        [hashToken(input.token), input.workspaceId],
      );
      return rows[0];
    });
  }

  async createMcpGrant(input: {
    workspaceId: string;
    clientId: string;
    subject: string;
    scopes?: readonly string[];
    ttlSeconds: number;
  }): Promise<{ id: string; token: string }> {
    const id = randomUUID();
    const token = newOpaqueToken('ostia_mcp_');
    await this.db.withWorkspace(input.workspaceId, async (db) => {
      await db.query(
        `INSERT INTO mcp_oauth_grants
           (id, workspace_id, client_id, subject, scopes, token_hash, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, now() + make_interval(secs => $7))`,
        [
          id,
          input.workspaceId,
          input.clientId,
          input.subject,
          input.scopes ?? [],
          hashToken(token),
          input.ttlSeconds,
        ],
      );
    });
    return { id, token };
  }

  async findMcpGrant(input: {
    token: string;
    workspaceId: string;
  }): Promise<{ id: string; clientId: string; subject: string; scopes: string[] } | undefined> {
    return await this.db.withWorkspace(input.workspaceId, async (db) => {
      const rows = await db.query<{
        id: string;
        client_id: string;
        subject: string;
        scopes: string[];
      }>(
        `SELECT id, client_id, subject, scopes FROM mcp_oauth_grants
          WHERE token_hash = $1 AND workspace_id = $2
            AND revoked_at IS NULL AND expires_at > now()`,
        [hashToken(input.token), input.workspaceId],
      );
      const row = rows[0];
      return row
        ? { id: row.id, clientId: row.client_id, subject: row.subject, scopes: row.scopes }
        : undefined;
    });
  }
}
