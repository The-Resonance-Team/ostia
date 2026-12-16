export type AccessIdentityConfig = {
  PUBLIC_URL: string;
  ACCESS_CLIENT_ID: string;
  ACCESS_CLIENT_SECRET: string;
  ACCESS_AUTHORIZATION_URL: string;
  ACCESS_TOKEN_URL: string;
  ACCESS_USERINFO_URL: string;
};

const callback = (env: AccessIdentityConfig) => new URL('/callback', env.PUBLIC_URL).href;

export async function signIn(env: AccessIdentityConfig, state: string, verifier: string) {
  const digest = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)),
  );
  const url = new URL(env.ACCESS_AUTHORIZATION_URL);
  const values = {
    response_type: 'code',
    client_id: env.ACCESS_CLIENT_ID,
    redirect_uri: callback(env),
    scope: 'openid email profile',
    state,
    code_challenge: btoa(String.fromCharCode(...digest))
      .replaceAll('+', '-')
      .replaceAll('/', '_')
      .replace(/=+$/u, ''),
    code_challenge_method: 'S256',
  };
  for (const [key, value] of Object.entries(values)) url.searchParams.set(key, value);
  return url.href;
}

export async function subject(env: AccessIdentityConfig, code: string, verifier: string) {
  const token = await fetch(env.ACCESS_TOKEN_URL, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      code_verifier: verifier,
      redirect_uri: callback(env),
      client_id: env.ACCESS_CLIENT_ID,
      client_secret: env.ACCESS_CLIENT_SECRET,
    }),
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  });
  if (!token.ok) throw new Error('Cloudflare Access sign-in failed');
  const { access_token: accessToken } = (await token.json()) as { access_token?: unknown };
  if (typeof accessToken !== 'string') throw new Error('Cloudflare Access did not issue a token');
  const user = await fetch(env.ACCESS_USERINFO_URL, {
    headers: { authorization: `Bearer ${accessToken}` },
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  });
  if (!user.ok) throw new Error('Cloudflare Access could not verify the user');
  const identity = (await user.json()) as { sub?: unknown };
  if (typeof identity.sub !== 'string' || !identity.sub)
    throw new Error('Cloudflare Access did not identify the user');
  return identity.sub;
}
