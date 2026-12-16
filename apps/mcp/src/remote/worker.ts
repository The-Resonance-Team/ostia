import {
  AuthorizationError,
  CimdFetchError,
  OAuthProvider,
  type OAuthHelpers,
} from '@cloudflare/workers-oauth-provider';
import { signIn, subject, type AccessIdentityConfig } from './access-identity';
import { BridgeError, bridge, catalog, handleMcp, type BridgeConfig } from './bridge';
import { consentPage, escapeHtml, html, serviceGrants } from './consent';

type Env = BridgeConfig &
  AccessIdentityConfig & {
    OAUTH_PROVIDER?: OAuthHelpers;
    OAUTH_KV: {
      get(key: string): Promise<string | null>;
      put(key: string, value: string, options: { expirationTtl: number }): Promise<void>;
      delete(key: string): Promise<void>;
    };
  };
type WorkerContext = { props?: { grantId?: string } };

function resource(env: Env) {
  return new URL('/mcp', env.PUBLIC_URL).href;
}

function pageHeaders(headers: Headers, nonce: string) {
  headers.set('content-type', 'text/html; charset=utf-8');
  headers.set(
    'content-security-policy',
    `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`,
  );
  headers.set('referrer-policy', 'no-referrer');
  headers.set('cache-control', 'no-store');
  return headers;
}

const defaultHandler = {
  async fetch(request: Request, env: Env) {
    const oauth = env.OAUTH_PROVIDER;
    if (!oauth) return new Response('OAuth is unavailable', { status: 503 });
    const url = new URL(request.url);
    const nonce = crypto.randomUUID();
    try {
      if (url.pathname === '/authorize' && request.method === 'GET') {
        const auth = await oauth.parseAuthRequest(request);
        if (
          auth.codeChallengeMethod !== 'S256' ||
          !auth.codeChallenge ||
          auth.resource !== resource(env)
        )
          return new Response(
            'A Control MCP authorization code request with S256 PKCE is required',
            { status: 400 },
          );
        const client = await oauth.describeConsent(auth);
        const pending = await oauth.beginConsent(auth);
        return new Response(
          html(
            `<h1>Connect to Control MCP</h1><p>Sign in to review access for <strong>${escapeHtml(client.clientName)}</strong>.</p>
<form method="post" action="/authorize">
<input type="hidden" name="handle" value="${escapeHtml(pending.handle)}">
<button name="decision" value="login">Sign in with Cloudflare Access</button>
<button name="decision" value="deny">Cancel</button></form>`,
            nonce,
          ),
          {
            headers: pageHeaders(pending.headers, nonce),
          },
        );
      }
      if (url.pathname === '/callback' && request.method === 'GET') {
        const upstream = await oauth.finishUpstream<{ verifier: string }>(request);
        const code = url.searchParams.get('code');
        if (!code)
          return new Response('Cloudflare Access sign-in was not completed', { status: 401 });
        const verified = await subject(env, code, upstream.data.verifier);
        const detail = await oauth.describeConsent(upstream.request);
        const directory = await catalog(env);
        const consent = await oauth.beginConsent(upstream.request);
        await env.OAUTH_KV.put(`control-consent:${consent.handle}`, verified, {
          expirationTtl: 300,
        });
        const headers = pageHeaders(consent.headers, nonce);
        for (const cookie of upstream.headers.getSetCookie()) headers.append('set-cookie', cookie);
        return new Response(consentPage(nonce, consent.handle, detail, directory), { headers });
      }
      if (url.pathname === '/authorize' && request.method === 'POST') {
        if (request.headers.get('origin') !== new URL(env.PUBLIC_URL).origin)
          return new Response('Invalid consent origin', { status: 403 });
        const form = await request.formData();
        const handle = String(form.get('handle') ?? '');
        const decision = form.get('decision');
        if (decision === 'deny') {
          const denied = await oauth.denyConsent(request, handle);
          await env.OAUTH_KV.delete(`control-consent:${handle}`);
          return new Response(null, { status: 302, headers: denied.headers });
        }
        if (decision === 'login') {
          const verifier = crypto.randomUUID() + crypto.randomUUID();
          const approved = await oauth.approveConsent(request, handle);
          const upstream = await oauth.beginUpstream(approved.request, {
            headers: approved.headers,
            data: { verifier },
          });
          upstream.headers.set('location', await signIn(env, upstream.state, verifier));
          return new Response(null, { status: 302, headers: upstream.headers });
        }
        const level = form.get('level');
        if (decision !== 'approve' || (level !== 'read' && level !== 'write' && level !== 'full'))
          return new Response('Choose a valid permission level', { status: 400 });
        const verified = await env.OAUTH_KV.get(`control-consent:${handle}`);
        if (!verified) return new Response('Sign in again before granting access', { status: 401 });
        const services = serviceGrants(form, await catalog(env));
        if (!services.length)
          return new Response('Choose one or more service accounts', { status: 400 });
        const approved = await oauth.approveConsent(request, handle, { scope: ['control:mcp'] });
        await env.OAUTH_KV.delete(`control-consent:${handle}`);
        const client = await oauth.describeConsent(approved.request);
        const grant = await bridge<{ id: string }>(env, 'grants', {
          subject: verified,
          clientId: approved.request.clientId,
          clientName: client.clientName,
          level,
          services,
        });
        const result = await oauth.completeAuthorization({
          request: approved.request,
          userId: encodeURIComponent(verified),
          metadata: {},
          scope: ['control:mcp'],
          props: { grantId: grant.id },
        });
        approved.headers.set('location', result.redirectTo);
        return new Response(null, { status: 302, headers: approved.headers });
      }
    } catch (error) {
      if (error instanceof AuthorizationError && error.redirectTo)
        return Response.redirect(error.redirectTo, 302);
      if (error instanceof AuthorizationError || error instanceof CimdFetchError)
        return new Response('Restart authorization from your MCP client', { status: 400 });
      return new Response('Control could not complete authorization', { status: 503 });
    }
    return new Response('Not found', { status: 404 });
  },
};

const apiHandler = {
  async fetch(request: Request, env: Env, ctx: WorkerContext) {
    if (!ctx.props?.grantId) return new Response('MCP authorization is required', { status: 401 });
    const origin = request.headers.get('origin');
    if (origin && origin !== new URL(env.PUBLIC_URL).origin)
      return new Response('Invalid MCP origin', { status: 403 });
    try {
      await bridge(env, `grants/${encodeURIComponent(ctx.props.grantId)}`);
    } catch (error) {
      if (!(error instanceof BridgeError) || error.status !== 403)
        return new Response('Control is temporarily unavailable', { status: 503 });
      const metadata = new URL('/.well-known/oauth-protected-resource/mcp', env.PUBLIC_URL);
      return new Response('MCP authorization has been revoked', {
        status: 401,
        headers: {
          'www-authenticate': `Bearer error="invalid_token", resource_metadata="${metadata.href}"`,
        },
      });
    }
    return handleMcp(request, env, ctx.props.grantId);
  },
};

export default {
  fetch(request: Request, env: Env, ctx: Parameters<OAuthProvider<Env>['fetch']>[2]) {
    const issuer = new URL(env.PUBLIC_URL).origin;
    return new OAuthProvider<Env>({
      apiRoute: '/mcp',
      apiHandler: apiHandler as never,
      defaultHandler,
      authorizeEndpoint: '/authorize',
      tokenEndpoint: '/oauth/token',
      clientRegistrationEndpoint: '/oauth/register',
      requiredScopes: ['control:mcp'],
      scopesSupported: ['control:mcp'],
      resourceMetadata: { resource: resource(env), authorization_servers: [issuer] },
      clientIdMetadataDocumentEnabled: true,
    }).fetch(request, env, ctx);
  },
};
