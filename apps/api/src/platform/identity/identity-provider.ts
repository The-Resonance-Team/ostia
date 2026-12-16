/** The external identity provider seam; the real provider is chosen in a later wave. */

export type ExternalIdentity = {
  readonly issuer: string;
  readonly subject: string;
  readonly email: string;
  readonly displayName?: string;
};

export type AuthorizationRequest = {
  readonly state: string;
  /** A test-only email hint; a real provider ignores it. */
  readonly hint?: string;
};

export interface IdentityProvider {
  readonly name: string;
  /** The URL that starts the upstream authorization. */
  authorizationUrl(request: AuthorizationRequest): string;
  /** Verifies the upstream answer and returns the identity it asserts. */
  exchange(input: { code: string }): Promise<ExternalIdentity>;
}

export class IdentityProviderUnavailableError extends Error {
  constructor() {
    super('No identity provider is configured');
    this.name = 'IdentityProviderUnavailableError';
  }
}

export class InvalidIdentityAssertionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidIdentityAssertionError';
  }
}

/**
 * A deterministic provider for tests and local development.
 *
 * It is only constructed when OSTIA_AUTH_FIXTURE=1: the "authorization code"
 * is the email itself, so there is no security claim to it. Production uses
 * a real provider or refuses to sign in.
 */
export class FixtureIdentityProvider implements IdentityProvider {
  readonly name = 'fixture';

  authorizationUrl({ state, hint }: AuthorizationRequest): string {
    const email = hint ?? 'fixture@example.test';
    const code = 'fixture:' + Buffer.from(email, 'utf8').toString('base64url');
    const params = new URLSearchParams({ code, state });
    return '/auth/callback?' + params.toString();
  }

  async exchange({ code }: { code: string }): Promise<ExternalIdentity> {
    if (!code.startsWith('fixture:')) {
      throw new InvalidIdentityAssertionError('The fixture code is invalid');
    }
    const email = Buffer.from(code.slice('fixture:'.length), 'base64url').toString('utf8');
    if (!/^[^@\s]+@[^@\s]+$/u.test(email)) {
      throw new InvalidIdentityAssertionError('The fixture code does not hold an email');
    }
    return {
      issuer: 'https://idp.ostia.test',
      subject: email,
      email,
      displayName: email.split('@')[0],
    };
  }
}

/** The production default until an identity provider is chosen: refuse, never guess. */
export class UnavailableIdentityProvider implements IdentityProvider {
  readonly name = 'unavailable';

  authorizationUrl(): string {
    throw new IdentityProviderUnavailableError();
  }

  async exchange(): Promise<ExternalIdentity> {
    throw new IdentityProviderUnavailableError();
  }
}
