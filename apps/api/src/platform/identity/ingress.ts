import { classifyHost, InvalidHostError, normalizeHost, type HostScope } from '../workspaces/host';
import type { WorkspaceStore } from '../workspaces/workspace-store';
import type { SessionStore } from './session-store';
import type { Principal } from './principal';
import type { WorkspaceSummary } from './request-context';
import { parseCookieHeader, SESSION_COOKIE } from './session-token';
import type { PrincipalStore } from './principal-store';

export type HeaderBag = Record<string, string | string[] | undefined>;

export class UnknownWorkspaceHostError extends Error {
  constructor(readonly host: string) {
    super(`No Workspace answers on ${host}`);
    this.name = 'UnknownWorkspaceHostError';
  }
}

export class UnauthenticatedError extends Error {
  constructor(message = 'Authentication is required') {
    super(message);
    this.name = 'UnauthenticatedError';
  }
}

export class MembershipRequiredError extends Error {
  constructor(message = 'You are not a member of this Workspace') {
    super(message);
    this.name = 'MembershipRequiredError';
  }
}

export type ResolvedRequest =
  | { readonly kind: 'apex'; readonly host: string }
  | {
      readonly kind: 'tenant';
      readonly host: string;
      readonly workspace: WorkspaceSummary;
      readonly principal?: Principal;
    }
  | { readonly kind: 'untrusted'; readonly host: string };

function header(headers: HeaderBag, name: string): string | undefined {
  const value = headers[name];
  if (Array.isArray(value)) {
    if (value.length > 1) throw new InvalidHostError(`${name} must have one value`);
    return value[0];
  }
  return value;
}

/**
 * Resolves one request in the mandatory order: host, then Workspace, then
 * principal.
 *
 * A host outside the configured suffix is never looked up; a host inside it
 * that no Workspace owns fails before any tenant table is touched. Only then
 * is a session or bearer token checked, always inside the resolved Workspace.
 */
export class Ingress {
  constructor(
    private readonly workspaces: WorkspaceStore,
    private readonly sessions: SessionStore,
    private readonly principals: PrincipalStore,
    private readonly baseDomain: string,
    private readonly trustProxy: boolean,
  ) {}

  async resolve(input: { headers: HeaderBag }): Promise<ResolvedRequest> {
    const forwarded = this.trustProxy ? header(input.headers, 'x-forwarded-host') : undefined;
    const host = normalizeHost(forwarded ?? header(input.headers, 'host'));
    const scope: HostScope = classifyHost(host, this.baseDomain);
    if (scope.kind === 'untrusted') return { kind: 'untrusted', host };
    if (scope.kind === 'apex') return { kind: 'apex', host };
    const workspace = await this.workspaces.resolveHost(host);
    if (!workspace) throw new UnknownWorkspaceHostError(host);
    const principal = await this.principal({
      headers: input.headers,
      host,
      workspaceId: workspace.workspaceId,
    });
    return {
      kind: 'tenant',
      host,
      workspace: { id: workspace.workspaceId, slug: workspace.slug },
      principal,
    };
  }

  /**
   * The three principal kinds, in a fixed order: a bearer token (gateway key
   * or MCP OAuth) wins over the browser session cookie.
   */
  private async principal(input: {
    headers: HeaderBag;
    host: string;
    workspaceId: string;
  }): Promise<Principal | undefined> {
    const authorization = header(input.headers, 'authorization');
    if (authorization !== undefined) {
      const match = /^Bearer\s+(\S+)$/iu.exec(authorization.trim());
      if (!match) throw new UnauthenticatedError('Use a Bearer token');
      const token = match[1]!;
      if (token.startsWith('ostia_gk_')) {
        const key = await this.principals.findGatewayKey({
          token,
          workspaceId: input.workspaceId,
        });
        if (!key) throw new UnauthenticatedError('The gateway key is not valid for this Workspace');
        return {
          kind: 'gateway_key',
          keyId: key.id,
          workspaceId: input.workspaceId,
          scopes: key.scopes,
        };
      }
      if (token.startsWith('ostia_mcp_')) {
        const grant = await this.principals.findMcpGrant({
          token,
          workspaceId: input.workspaceId,
        });
        if (!grant) throw new UnauthenticatedError('The MCP grant is not valid for this Workspace');
        return {
          kind: 'mcp_oauth',
          grantId: grant.id,
          workspaceId: input.workspaceId,
          clientId: grant.clientId,
          subject: grant.subject,
          scopes: grant.scopes,
        };
      }
      throw new UnauthenticatedError('Unknown bearer token');
    }

    const token = parseCookieHeader(header(input.headers, 'cookie'))[SESSION_COOKIE];
    if (!token) return undefined;
    const session = await this.sessions.findSession({
      token,
      workspaceId: input.workspaceId,
      host: input.host,
    });
    // A stale or foreign cookie is anonymous, never a pass.
    if (!session) return undefined;
    const membership = await this.workspaces.membership(session.userId, input.workspaceId);
    if (!membership) throw new MembershipRequiredError();
    return {
      kind: 'operator_user',
      userId: session.userId,
      workspaceId: input.workspaceId,
      role: membership.role,
      sessionId: session.id,
    };
  }
}
