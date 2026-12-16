import { json } from '../fake-server';

/** One Turso database as `GET /v1/organizations/{slug}/databases` returns it. */
type TursoDatabase = {
  Name: string;
  DbId: string;
  Hostname: string;
  group: string;
  primaryRegion: string;
};

type Organization = { name: string; slug: string; type: 'personal' | 'team' };

/** Per-account mutable state: its organizations, their databases and allowances. */
type AccountState = {
  organizations: Organization[];
  databases: Map<string, TursoDatabase[]>;
  /** The plan's database allowance per organization slug. */
  allowances: Map<string, number>;
};

/**
 * A stateful stand-in for the Turso Platform API endpoints the adapter calls
 * (`https://api.turso.tech`, Bearer platform token):
 *
 * - `GET /v1/organizations` - the token's organizations;
 * - `GET /v1/organizations/{slug}/databases` - `{ databases }` per organization;
 * - `GET /v1/organizations/{slug}/usage` - `{ organization: { usage: { databases } } }`,
 *   which a slug may refuse with 403 to exercise the unknown-headroom path.
 *
 * The token maps to one account: a second account never sees the first's
 * organizations or databases.
 */
export function fakeTurso() {
  const tokens: Record<string, string> = {
    'turso-token-default': 'default',
    'turso-token-work': 'work',
  };
  const accounts = new Map<string, AccountState>();
  const state = (name: string): AccountState => {
    let entry = accounts.get(name);
    if (!entry) {
      entry = { organizations: [], databases: new Map(), allowances: new Map() };
      accounts.set(name, entry);
    }
    return entry;
  };

  const add = (
    account: string,
    slug: string,
    organization: Organization,
    allowance: number,
    databases: { name: string }[],
  ) => {
    const s = state(account);
    s.organizations.push(organization);
    s.databases.set(
      slug,
      databases.map(({ name }) => ({
        Name: name,
        DbId: `db-${slug}-${name}`,
        Hostname: `${name}-${slug}.turso.io`,
        group: 'default',
        primaryRegion: 'aws-us-east-1',
      })),
    );
    s.allowances.set(slug, allowance);
  };

  add('default', 'xiro', { name: 'personal', slug: 'xiro', type: 'personal' }, 500, [
    { name: 'app' },
    { name: 'jobs' },
  ]);
  add('work', 'hub', { name: 'team', slug: 'hub', type: 'team' }, 2, [{ name: 'control' }]);

  const unauthorized = () => json({ error: 'unauthorized' }, 401);

  return async (request: Request, url: URL): Promise<Response> => {
    const token = (request.headers.get('authorization') ?? '').replace(/^Bearer /u, '');
    const account = tokens[token];
    if (!account) return unauthorized();
    const s = state(account);

    if (request.method === 'GET' && url.pathname === '/v1/organizations') {
      return json(s.organizations);
    }
    const match = url.pathname.match(/^\/v1\/organizations\/([^/]+)\/(databases|usage)$/u);
    if (request.method === 'GET' && match) {
      const [, slug, surface] = match;
      const organization = s.organizations.find((entry) => entry.slug === slug);
      if (!organization) return json({ error: 'organization not found' }, 404);
      if (surface === 'databases') return json({ databases: s.databases.get(slug) ?? [] });
      // The work team's usage is forbidden: that organization's headroom is unknown.
      if (account === 'work') return json({ error: 'forbidden' }, 403);
      return json({
        organization: { name: organization.name, usage: { databases: s.allowances.get(slug) } },
      });
    }

    return json({ error: `unsupported ${request.method} ${url.pathname}` }, 404);
  };
}
