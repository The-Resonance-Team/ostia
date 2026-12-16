import { json } from '../fake-server';

/** One Supabase project as the fake stores it. */
type SupabaseProject = {
  id: string;
  ref: string;
  name: string;
  region: string;
  organization_slug: string;
  status: string;
  created_at: string;
};

/** One storage bucket of a project, as `GET /v1/projects/{ref}/storage/buckets` returns it. */
type StorageBucket = {
  id: string;
  name: string;
  public: boolean;
  owner: string;
  created_at: string;
  updated_at: string;
};

/** One edge function of a project, as `GET /v1/projects/{ref}/functions` returns it. */
type EdgeFunction = {
  id: string;
  slug: string;
  name: string;
  status: string;
  version: number;
  created_at: number;
  updated_at: number;
};

type AccountState = {
  projects: Map<string, SupabaseProject>;
  buckets: Map<string, StorageBucket[]>;
  functions: Map<string, EdgeFunction[]>;
};

/**
 * A stateful stand-in for the Supabase Management API endpoints the adapters
 * call (`https://api.supabase.com/v1`, Bearer access token):
 *
 * - `GET /projects` - every project of the account;
 * - `GET /projects/{ref}/storage/buckets` - one project's buckets;
 * - `GET /projects/{ref}/functions` - one project's edge functions.
 *
 * The token maps to one account and every project is scoped by it, so a
 * second account never sees the first account's projects.
 */
export function fakeSupabase() {
  const tokens: Record<string, string> = {
    'sbp-token-default': 'default',
    'sbp-token-work': 'work',
  };
  const accounts = new Map<string, AccountState>();
  const state = (name: string): AccountState => {
    let entry = accounts.get(name);
    if (!entry) {
      entry = { projects: new Map(), buckets: new Map(), functions: new Map() };
      accounts.set(name, entry);
    }
    return entry;
  };

  const project = (account: string, ref: string, name: string): SupabaseProject => ({
    id: `deprecated-id-${ref}`,
    ref,
    name,
    region: 'us-east-1',
    organization_slug: account,
    status: 'ACTIVE_HEALTHY',
    created_at: '2026-01-01T00:00:00Z',
  });

  // Each account owns its own projects, with their buckets and functions.
  const defaultState = state('default');
  defaultState.projects.set(
    'abcdefghijklmnopqrst',
    project('default', 'abcdefghijklmnopqrst', 'app-default'),
  );
  defaultState.projects.set(
    'mlkjihgfedcbazyxwvut',
    project('default', 'mlkjihgfedcbazyxwvut', 'staging-default'),
  );
  defaultState.buckets.set('abcdefghijklmnopqrst', [
    {
      id: 'avatars',
      name: 'avatars',
      public: true,
      owner: '',
      created_at: '2026-02-01T08:30:00Z',
      updated_at: '2026-02-01T08:30:00Z',
    },
    {
      id: 'documents',
      name: 'documents',
      public: false,
      owner: 'service_role',
      created_at: '2026-02-02T09:00:00Z',
      updated_at: '2026-02-02T09:00:00Z',
    },
  ]);
  defaultState.functions.set('abcdefghijklmnopqrst', [
    {
      id: 'fn-1-default',
      slug: 'hello-world',
      name: 'hello-world',
      status: 'ACTIVE',
      version: 4,
      created_at: 1735689600000,
      updated_at: 1748736000000,
    },
  ]);
  const workState = state('work');
  workState.projects.set(
    'zyxwvutsrqponmlkjihg',
    project('work', 'zyxwvutsrqponmlkjihg', 'app-work'),
  );
  workState.buckets.set('zyxwvutsrqponmlkjihg', [
    {
      id: 'assets',
      name: 'assets',
      public: false,
      owner: 'service_role',
      created_at: '2026-03-01T08:30:00Z',
      updated_at: '2026-03-01T08:30:00Z',
    },
  ]);
  workState.functions.set('zyxwvutsrqponmlkjihg', [
    {
      id: 'fn-1-work',
      slug: 'stripe-webhook',
      name: 'stripe-webhook',
      status: 'ACTIVE',
      version: 2,
      created_at: 1735776000000,
      updated_at: 1748822400000,
    },
  ]);

  const unauthorized = () => json({ message: 'Unauthorized' }, 401);

  return async (request: Request, url: URL): Promise<Response> => {
    const token = (request.headers.get('authorization') ?? '').replace(/^Bearer /u, '');
    const account = tokens[token];
    if (!account) return unauthorized();
    const s = state(account);

    if (request.method === 'GET' && url.pathname === '/v1/projects') {
      return json([...s.projects.values()]);
    }
    const projectPath = url.pathname.match(
      /^\/v1\/projects\/([^/]+)\/(storage\/buckets|functions)$/u,
    );
    if (request.method === 'GET' && projectPath) {
      const [, ref, surface] = projectPath;
      if (!s.projects.has(ref)) return json({ message: 'Project not found' }, 404);
      return json(
        surface === 'storage/buckets' ? (s.buckets.get(ref) ?? []) : (s.functions.get(ref) ?? []),
      );
    }

    return json({ message: `unsupported ${request.method} ${url.pathname}` }, 404);
  };
}
