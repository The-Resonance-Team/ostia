import type { SqlDatabase } from '../database';
import type { PlatformConfig } from '../platform-config';
import type { BetaAdmission } from '../beta/beta-admission';
import type { WorkspaceStore } from '../workspaces/workspace-store';
import type { ExternalIdentity, IdentityProvider } from './identity-provider';
import { BetaAccessRequiredError } from '../beta/beta-admission';
import { MembershipRequiredError, UnauthenticatedError } from './ingress';
import { hasControlCharacters, parseReturnTo } from './redirect';
import type { SessionStore } from './session-store';
import { hashToken, newOpaqueToken, sameHash } from './session-token';

export type AuthServiceDependencies = {
  readonly db: SqlDatabase;
  readonly workspaces: WorkspaceStore;
  readonly sessions: SessionStore;
  readonly identityProvider: IdentityProvider;
  readonly beta: BetaAdmission;
  readonly config: PlatformConfig;
};

export type TargetWorkspace = {
  readonly workspaceId: string;
  readonly host: string;
  readonly returnPath: string;
};

/**
 * The browser sign-in flow of ADR 0022.
 *
 * The apex starts one identity session and redirects to the identity provider;
 * the callback on the apex consumes it and hands a single-use code to exactly
 * one tenant host; that host sets its own host-only session cookie. The cookie
 * is never set on the apex with a Domain attribute.
 */
export class AuthService {
  constructor(private readonly deps: AuthServiceDependencies) {}

  async beginSignIn(input: {
    returnTo?: unknown;
    emailHint?: string;
    invite?: string;
  }): Promise<{ identityToken: string; authorizationUrl: string }> {
    const { config, sessions, identityProvider, beta } = this.deps;
    const invite = input.invite ? await beta.inviteForSignIn(input.invite) : undefined;
    const target = parseReturnTo(input.returnTo, config.baseDomain);
    const returnTo =
      target === undefined
        ? undefined
        : target.kind === 'path'
          ? target.path
          : target.url.toString();
    const state = newOpaqueToken('ostia_state_');
    const { token } = await sessions.createIdentitySession({
      state,
      returnTo,
      ...(invite ? { inviteId: invite.id } : {}),
      ttlSeconds: config.identitySessionTtlSeconds,
    });
    const authorizationUrl = identityProvider.authorizationUrl({
      state,
      hint: input.emailHint ?? invite?.email,
    });
    return { identityToken: token, authorizationUrl };
  }

  /** Consumes the apex identity session and returns the tenant handoff URL. */
  async completeCallback(input: {
    identityToken: string | undefined;
    code: string | undefined;
    state: string | undefined;
  }): Promise<{ redirectUrl: string }> {
    const { config, sessions, identityProvider, db } = this.deps;
    if (!input.identityToken) throw new UnauthenticatedError('The sign-in session is missing');
    if (!input.code || !input.state)
      throw new UnauthenticatedError('The sign-in answer is incomplete');
    const identitySession = await sessions.findIdentitySession(input.identityToken);
    if (!identitySession) throw new UnauthenticatedError('The sign-in session expired');
    if (!sameHash(identitySession.stateHash, hashToken(input.state))) {
      throw new UnauthenticatedError('The sign-in state does not match');
    }
    const identity: ExternalIdentity = await identityProvider.exchange({ code: input.code });
    const users = await db.query<{ id: string; deleted_at: unknown }>(
      'SELECT id, deleted_at FROM users WHERE identity_issuer = $1 AND identity_subject = $2',
      [identity.issuer, identity.subject],
    );
    let userId = users[0]?.id;
    if (users[0]?.deleted_at) {
      throw new UnauthenticatedError('This account is deleted');
    }
    if (!userId) {
      // Beta is invite-only: an unknown identity needs the invite named by the
      // sign-in link or an open invite for its verified email.
      const admitted = await this.deps.beta.admitIdentity({
        identity,
        ...(identitySession.inviteId ? { inviteId: identitySession.inviteId } : {}),
      });
      if (!admitted) throw new BetaAccessRequiredError();
      userId = admitted.userId;
    }
    const target = await this.targetWorkspace(userId, identitySession.returnTo);
    const handoff = await sessions.createHandoffCode({
      workspaceId: target.workspaceId,
      userId,
      host: target.host,
      identitySessionId: identitySession.id,
      returnPath: target.returnPath,
      ttlSeconds: config.handoffTtlSeconds,
    });
    await sessions.revokeIdentitySession(identitySession.id);
    const url = new URL(`${config.publicScheme}://${target.host}/auth/handoff`);
    url.searchParams.set('code', handoff);
    return { redirectUrl: url.toString() };
  }

  /** Exchanges a handoff code for a session on the tenant host that owns it. */
  async exchangeHandoff(input: {
    code: string | undefined;
    host: string;
    workspaceId: string;
  }): Promise<{ token: string; returnPath: string }> {
    const { config, sessions, workspaces } = this.deps;
    if (!input.code) throw new UnauthenticatedError('The handoff code is missing');
    const consumed = await sessions.consumeHandoffCode({
      code: input.code,
      workspaceId: input.workspaceId,
      host: input.host,
    });
    if (!consumed) throw new UnauthenticatedError('The handoff code is invalid or expired');
    const membership = await workspaces.membership(consumed.userId, input.workspaceId);
    if (!membership) throw new MembershipRequiredError();
    const { token } = await sessions.createSession({
      workspaceId: input.workspaceId,
      userId: consumed.userId,
      host: input.host,
      ttlSeconds: config.sessionTtlSeconds,
    });
    return { token, returnPath: safePath(consumed.returnPath) };
  }

  async signOut(input: { token: string | undefined; workspaceId: string }): Promise<void> {
    if (!input.token) return;
    await this.deps.sessions.revokeSession({ token: input.token, workspaceId: input.workspaceId });
  }

  private async targetWorkspace(
    userId: string,
    returnTo: string | undefined,
  ): Promise<TargetWorkspace> {
    const { workspaces, config } = this.deps;
    const memberships = await workspaces.listForUser(userId);
    const first = memberships[0];
    if (!first) throw new MembershipRequiredError('No Workspace for this user');
    if (returnTo === undefined) {
      return { workspaceId: first.workspaceId, host: first.host, returnPath: '/' };
    }
    const target = parseReturnTo(returnTo, config.baseDomain);
    if (target?.kind === 'path') {
      return { workspaceId: first.workspaceId, host: first.host, returnPath: target.path };
    }
    if (target?.kind === 'url') {
      // The apex URL is the same browser host; only a tenant host selects another Workspace.
      if (target.url.hostname === config.baseDomain) {
        return {
          workspaceId: first.workspaceId,
          host: first.host,
          returnPath: target.url.pathname + target.url.search,
        };
      }
      const resolved = await workspaces.resolveHost(target.url.hostname);
      const member = resolved
        ? memberships.find((entry) => entry.workspaceId === resolved.workspaceId)
        : undefined;
      if (!member) throw new MembershipRequiredError('You are not a member of that Workspace');
      return {
        workspaceId: member.workspaceId,
        host: member.host,
        returnPath: target.url.pathname + target.url.search,
      };
    }
    return { workspaceId: first.workspaceId, host: first.host, returnPath: '/' };
  }
}

/** Only a same-host absolute path may be a redirect target after sign-in. */
export function safePath(value: string): string {
  if (!value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return '/';
  if (hasControlCharacters(value)) return '/';
  return value;
}
