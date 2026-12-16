/** The three kinds of caller the platform distinguishes. */

export type PrincipalKind = 'operator_user' | 'gateway_key' | 'mcp_oauth';

export type MembershipRole = 'owner' | 'admin' | 'member';

/** A signed-in browser user, scoped to one Workspace by the host. */
export type OperatorPrincipal = {
  readonly kind: 'operator_user';
  readonly userId: string;
  readonly workspaceId: string;
  readonly role: MembershipRole;
  readonly sessionId: string;
};

/** A machine client presenting a gateway key. */
export type GatewayKeyPrincipal = {
  readonly kind: 'gateway_key';
  readonly keyId: string;
  readonly workspaceId: string;
  readonly scopes: readonly string[];
};

/** A remote MCP client presenting an OAuth grant. */
export type McpOAuthPrincipal = {
  readonly kind: 'mcp_oauth';
  readonly grantId: string;
  readonly workspaceId: string;
  readonly clientId: string;
  readonly subject: string;
  readonly scopes: readonly string[];
};

export type Principal = OperatorPrincipal | GatewayKeyPrincipal | McpOAuthPrincipal;

/** Who an audit row names: the principal kind and its stable id. */
export type AuditActor = {
  readonly kind: PrincipalKind | 'system';
  readonly id: string;
};

export const SYSTEM_ACTOR: AuditActor = { kind: 'system', id: 'system' };

export function auditActor(principal: Principal): AuditActor {
  switch (principal.kind) {
    case 'operator_user':
      return { kind: principal.kind, id: principal.userId };
    case 'gateway_key':
      return { kind: principal.kind, id: principal.keyId };
    case 'mcp_oauth':
      return { kind: principal.kind, id: principal.grantId };
  }
}
