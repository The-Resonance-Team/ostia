import { json } from '../fake-server';

/** What the fake Cloudflare API does for the next request. */
export type CloudflareProductsScenario =
  'success' | 'unauthorized' | 'forbidden' | 'rate-limit' | 'timeout' | 'malformed';

export type FixtureToken = {
  readonly value: string;
  readonly id: string;
};

export type FixtureBucket = {
  name: string;
  creation_date: string;
  jurisdiction: string;
  location: string;
};

export type FixtureD1 = { uuid: string; name: string; created_at: string; num_tables: number };
export type FixtureKv = { id: string; title: string };
export type FixtureQueue = { queue_id: string; queue_name: string };
export type FixtureModel = { id: string; name: string; task: string };
export type FixtureZone = { id: string; name: string };

export type CloudflareProductsFixtureOptions = {
  scenario?: CloudflareProductsScenario;
  tokens?: readonly FixtureToken[];
  buckets?: readonly string[];
  d1?: number;
  kv?: number;
  queues?: number;
  models?: number;
  indexes?: number;
  zones?: number;
  /** How many rows one page holds (R2 cursor pages, D1/KV/AI/DNS page numbers). */
  pageSize?: number;
  delayMs?: number;
};

export const PRODUCTS_ACCOUNT = 'a'.repeat(32);
export const PRODUCTS_TOKEN = 'fixture-products-token';
export const PRODUCTS_TOKEN_ID = 'f'.repeat(32);
export const READ_GROUP_ID = '1'.repeat(32);
export const WRITE_GROUP_ID = '2'.repeat(32);

type StoredToken = {
  id: string;
  name: string;
  issued_on: string;
  expires_on: string;
  policies: {
    effect: string;
    resources: Record<string, unknown>;
    permission_groups: { id: string }[];
  }[];
};

/**
 * The mutable state of the fake, so a test can flip one upstream answer
 * between calls (a revoke failing, a create succeeding) without restarting.
 */
export type CloudflareProductsState = {
  scenario: CloudflareProductsScenario;
  buckets: FixtureBucket[];
  tokens: StoredToken[];
  d1: FixtureD1[];
  kv: FixtureKv[];
  queues: FixtureQueue[];
  workers: string[];
  models: FixtureModel[];
  indexes: { name: string; config: { dimensions: number; metric: string } }[];
  zones: FixtureZone[];
  dnsRecords: Record<string, { id: string; type: string; name: string; content: string }[]>;
  /** Fail the next N requests whose "METHOD path" starts with the key. */
  faults: Map<string, number>;
  /** Hold the next N requests whose "METHOD path" starts with the key, never answering. */
  hangs: Map<string, number>;
  /** When a token POST fails, still create the token first (an ambiguous upstream fault). */
  createTokenThenFail: boolean;
  /** When a bucket POST fails, still create the bucket first (an ambiguous upstream fault). */
  createBucketThenFail: boolean;
  /** A token DELETE answers success but the token stays listed (unconfirmed revoke). */
  keepTokenOnDelete: boolean;
  fail(prefix: string, times?: number): void;
  hang(prefix: string, times?: number): void;
  clearFaults(): void;
};

export type CloudflareProductsFixture = {
  state: CloudflareProductsState;
  handler: (request: Request, url: URL) => Response | Promise<Response>;
};

const error = (status: number, message: string) =>
  json({ success: false, errors: [{ code: status * 100, message }] }, status);

const ok = (result: unknown, resultInfo?: unknown) =>
  json({
    success: true,
    result,
    ...(resultInfo !== undefined && { result_info: resultInfo }),
  });

const hex = (value: number) => value.toString(16).padStart(2, '0').repeat(16);

function page<T>(rows: readonly T[], pageNumber: number, perPage: number) {
  return rows.slice((pageNumber - 1) * perPage, pageNumber * perPage);
}

function info(rows: readonly unknown[], pageNumber: number, perPage: number) {
  return {
    page: pageNumber,
    per_page: perPage,
    count: page(rows, pageNumber, perPage).length,
    total_count: rows.length,
    total_pages: Math.max(1, Math.ceil(rows.length / perPage)),
  };
}

/**
 * Replays the Cloudflare endpoints the product module calls, with each
 * product's own paging convention and mutable failure points. Every answer
 * goes through the same envelope shape the real API uses.
 */
export function cloudflareProductsFixture(
  options: CloudflareProductsFixtureOptions = {},
): CloudflareProductsFixture {
  const pageSize = options.pageSize ?? 2;
  const delayMs = options.delayMs ?? 250;
  const state: CloudflareProductsState = {
    scenario: options.scenario ?? 'success',
    buckets: (options.buckets ?? ['reports', 'media', 'backups']).map((name, index) => ({
      name,
      creation_date: `2026-12-0${index + 1}T00:00:00.000Z`,
      jurisdiction: 'default',
      location: 'weur',
    })),
    tokens: [],
    d1: Array.from({ length: options.d1 ?? 3 }, (_, index) => ({
      uuid: `d1-${index + 1}`,
      name: `db-${index + 1}`,
      created_at: '2026-12-01T00:00:00.000Z',
      num_tables: index + 1,
    })),
    kv: Array.from({ length: options.kv ?? 3 }, (_, index) => ({
      id: `kv-${index + 1}`,
      title: `namespace-${index + 1}`,
    })),
    queues: Array.from({ length: options.queues ?? 3 }, (_, index) => ({
      queue_id: `queue-${index + 1}`,
      queue_name: `queue-${index + 1}`,
    })),
    workers: ['api-worker', 'cron-worker'],
    models: Array.from({ length: options.models ?? 3 }, (_, index) => ({
      id: `@cf/model-${index + 1}`,
      name: `Model ${index + 1}`,
      task: 'Text Generation',
    })),
    indexes: Array.from({ length: options.indexes ?? 2 }, (_, index) => ({
      name: `index-${index + 1}`,
      config: { dimensions: 768, metric: 'cosine' },
    })),
    zones: Array.from({ length: options.zones ?? 3 }, (_, index) => ({
      id: `zone-${index + 1}`,
      name: `zone${index + 1}.example.test`,
    })),
    dnsRecords: {},
    faults: new Map(),
    hangs: new Map(),
    createTokenThenFail: false,
    createBucketThenFail: false,
    keepTokenOnDelete: false,
    fail(prefix: string, times = 1) {
      this.faults.set(prefix, times);
    },
    hang(prefix: string, times = 1) {
      this.hangs.set(prefix, times);
    },
    clearFaults() {
      this.faults.clear();
      this.hangs.clear();
    },
  };

  const tokens: FixtureToken[] = options.tokens?.length
    ? [...options.tokens]
    : [{ value: PRODUCTS_TOKEN, id: PRODUCTS_TOKEN_ID }];

  return {
    state,
    handler: async (request, url) => {
      switch (state.scenario) {
        case 'unauthorized':
          return error(401, 'Authentication error');
        case 'forbidden':
          return error(403, 'Unauthorized to access requested resource');
        case 'rate-limit':
          return error(429, 'Rate limited');
        case 'timeout':
          await new Promise((resolve) => setTimeout(resolve, delayMs));
          break;
        case 'malformed':
          return new Response('this is not json', {
            status: 200,
            headers: { 'content-type': 'text/plain' },
          });
        case 'success':
          break;
      }

      const value = (request.headers.get('authorization') ?? '').replace(/^Bearer /u, '');
      if (!tokens.some((token) => token.value === value)) return error(401, 'Authentication error');

      const path = url.pathname.replace(/^\/client\/v4/u, '');
      const method = request.method;
      for (const [prefix, remaining] of state.hangs) {
        if (!`${method} ${path}`.startsWith(prefix)) continue;
        if (remaining <= 1) state.hangs.delete(prefix);
        else state.hangs.set(prefix, remaining - 1);
        // A write that reached the provider but never answers: the token is
        // created, the caller only sees its own timeout.
        if (method === 'POST' && path.endsWith('/tokens') && state.createTokenThenFail) {
          const body = (await request.json()) as Omit<StoredToken, 'id' | 'issued_on'>;
          state.tokens.push({
            ...body,
            id: hex(state.tokens.length + 9),
            issued_on: new Date().toISOString(),
          });
        }
        return await new Promise<Response>(() => {});
      }
      for (const [prefix, remaining] of state.faults) {
        if (`${method} ${path}`.startsWith(prefix)) {
          if (remaining <= 1) state.faults.delete(prefix);
          else state.faults.set(prefix, remaining - 1);
          if (method === 'POST' && path.endsWith('/tokens') && state.createTokenThenFail) {
            const body = (await request.json()) as Omit<StoredToken, 'id' | 'issued_on'>;
            state.tokens.push({
              ...body,
              id: hex(state.tokens.length + 9),
              issued_on: new Date().toISOString(),
            });
          }
          if (method === 'POST' && path.endsWith('/r2/buckets') && state.createBucketThenFail) {
            const body = (await request.json()) as { name?: string };
            state.buckets.push({
              name: body.name ?? '',
              creation_date: new Date().toISOString(),
              jurisdiction: 'default',
              location: 'weur',
            });
          }
          return error(500, 'fixture upstream failure');
        }
      }

      const pageNumber = Number(url.searchParams.get('page') ?? '1');

      // R2 buckets: cursor paging.
      if (path.match(/^\/accounts\/[^/]+\/r2\/buckets$/u)) {
        if (method === 'GET') {
          const start = Number(url.searchParams.get('cursor') ?? '0');
          const slice = state.buckets.slice(start, start + pageSize);
          const next =
            start + pageSize < state.buckets.length ? String(start + pageSize) : undefined;
          return ok({ buckets: slice }, next === undefined ? { cursor: null } : { cursor: next });
        }
        if (method === 'POST') {
          const body = (await request.json()) as { name?: string };
          const name = body.name ?? '';
          if (state.buckets.some((bucket) => bucket.name === name))
            return error(409, 'bucket already exists');
          state.buckets.push({
            name,
            creation_date: '2026-12-16T00:00:00.000Z',
            jurisdiction: 'default',
            location: 'weur',
          });
          return ok({ name });
        }
      }
      const bucket = path.match(/^\/accounts\/[^/]+\/r2\/buckets\/([^/]+)$/u);
      if (bucket) {
        const name = decodeURIComponent(bucket[1]!);
        const found = state.buckets.find((entry) => entry.name === name);
        if (method === 'GET') return found ? ok(found) : error(404, 'bucket not found');
        if (method === 'DELETE') {
          if (!found) return error(404, 'bucket not found');
          state.buckets = state.buckets.filter((entry) => entry.name !== name);
          return json({ success: true, result: null });
        }
      }
      const bucketSection = path.match(/^\/accounts\/[^/]+\/r2\/buckets\/([^/]+)\/(.+)$/u);
      if (bucketSection && method === 'GET') {
        const name = decodeURIComponent(bucketSection[1]!);
        if (!state.buckets.some((entry) => entry.name === name))
          return error(404, 'bucket not found');
        return ok({ section: bucketSection[2], bucket: name });
      }

      // Token permission groups and account tokens.
      if (path.match(/^\/accounts\/[^/]+\/tokens\/permission_groups$/u) && method === 'GET') {
        const name = url.searchParams.get('name') ?? '';
        const id = name.includes('Read')
          ? READ_GROUP_ID
          : name.includes('Write')
            ? WRITE_GROUP_ID
            : undefined;
        return ok(id ? [{ id, name }] : []);
      }
      if (path.match(/^\/accounts\/[^/]+\/tokens$/u)) {
        if (method === 'GET') {
          return ok(page(state.tokens, pageNumber, 50), info(state.tokens, pageNumber, 50));
        }
        if (method === 'POST') {
          const body = (await request.json()) as Omit<StoredToken, 'id' | 'issued_on'>;
          const token: StoredToken = {
            ...body,
            id: hex(state.tokens.length + 3),
            issued_on: new Date().toISOString(),
          };
          state.tokens.push(token);
          return ok({ id: token.id, value: `secret-of-${token.id}` });
        }
      }
      const tokenPath = path.match(/^\/accounts\/[^/]+\/tokens\/([^/]+)$/u);
      if (tokenPath) {
        const id = tokenPath[1]!;
        const found = state.tokens.find((entry) => entry.id === id);
        if (method === 'GET') return found ? ok(found) : error(404, 'token not found');
        if (method === 'DELETE') {
          if (!found) return error(404, 'token not found');
          if (!state.keepTokenOnDelete)
            state.tokens = state.tokens.filter((entry) => entry.id !== id);
          return json({ success: true, result: null });
        }
      }

      // D1: page/total_pages.
      if (path.match(/^\/accounts\/[^/]+\/d1\/database$/u)) {
        if (method === 'GET')
          return ok(page(state.d1, pageNumber, pageSize), info(state.d1, pageNumber, pageSize));
        if (method === 'POST') {
          const body = (await request.json()) as { name?: string };
          const database = {
            uuid: `d1-${state.d1.length + 1}`,
            name: body.name ?? 'new',
            created_at: '2026-12-16T00:00:00.000Z',
            num_tables: 0,
          };
          state.d1.push(database);
          return ok(database);
        }
      }
      const d1 = path.match(/^\/accounts\/[^/]+\/d1\/database\/([^/]+)$/u);
      if (d1) {
        const id = d1[1]!;
        const found = state.d1.find((entry) => entry.uuid === id);
        if (method === 'GET') return found ? ok(found) : error(404, 'database not found');
        if (method === 'DELETE') {
          if (!found) return error(404, 'database not found');
          state.d1 = state.d1.filter((entry) => entry.uuid !== id);
          return json({ success: true, result: null });
        }
      }

      // KV: page/total_count.
      if (path.match(/^\/accounts\/[^/]+\/storage\/kv\/namespaces$/u)) {
        if (method === 'GET')
          return ok(page(state.kv, pageNumber, pageSize), info(state.kv, pageNumber, pageSize));
        if (method === 'POST') {
          const body = (await request.json()) as { title?: string };
          const namespace = { id: `kv-${state.kv.length + 1}`, title: body.title ?? 'new' };
          state.kv.push(namespace);
          return ok(namespace);
        }
      }
      const kv = path.match(/^\/accounts\/[^/]+\/storage\/kv\/namespaces\/([^/]+)(\/keys)?$/u);
      if (kv) {
        const id = kv[1]!;
        const found = state.kv.find((entry) => entry.id === id);
        if (kv[2] && method === 'GET') return ok([{ name: 'alpha' }, { name: 'beta' }]);
        if (method === 'GET') return found ? ok(found) : error(404, 'namespace not found');
        if (method === 'DELETE') {
          if (!found) return error(404, 'namespace not found');
          state.kv = state.kv.filter((entry) => entry.id !== id);
          return json({ success: true, result: null });
        }
      }

      // Queues: page/total_pages.
      if (path.match(/^\/accounts\/[^/]+\/queues$/u)) {
        if (method === 'GET')
          return ok(
            page(state.queues, pageNumber, pageSize),
            info(state.queues, pageNumber, pageSize),
          );
        if (method === 'POST') {
          const body = (await request.json()) as { queue_name?: string };
          const queue = {
            queue_id: `queue-${state.queues.length + 1}`,
            queue_name: body.queue_name ?? 'new',
          };
          state.queues.push(queue);
          return ok(queue);
        }
      }
      const queue = path.match(/^\/accounts\/[^/]+\/queues\/([^/]+)(\/consumers)?$/u);
      if (queue) {
        const id = queue[1]!;
        const found = state.queues.find((entry) => entry.queue_id === id);
        if (queue[2] && method === 'GET') return ok([]);
        if (method === 'GET') return found ? ok(found) : error(404, 'queue not found');
        if (method === 'DELETE') {
          if (!found) return error(404, 'queue not found');
          state.queues = state.queues.filter((entry) => entry.queue_id !== id);
          return json({ success: true, result: null });
        }
      }

      // Workers: one collection.
      if (path.match(/^\/accounts\/[^/]+\/workers\/scripts$/u) && method === 'GET')
        return ok(state.workers.map((id) => ({ id, handlers: ['fetch'] })));
      const worker = path.match(/^\/accounts\/[^/]+\/workers\/scripts\/([^/]+)(\/settings)?$/u);
      if (worker) {
        const name = decodeURIComponent(worker[1]!);
        if (!state.workers.includes(name)) return error(404, 'script not found');
        if (worker[2] && method === 'GET') return ok({ bindings: [] });
        if (method === 'DELETE') {
          state.workers = state.workers.filter((entry) => entry !== name);
          return json({ success: true, result: null });
        }
      }
      if (path.match(/^\/accounts\/[^/]+\/workers\/subdomain$/u) && method === 'GET')
        return ok({ subdomain: 'fixture' });

      // Workers AI: page/total_pages, plus a run.
      if (path.match(/^\/accounts\/[^/]+\/ai\/models\/search$/u) && method === 'GET') {
        const search = url.searchParams.get('search');
        const rows = search ? state.models.filter((model) => model.id === search) : state.models;
        return ok(page(rows, pageNumber, pageSize), info(rows, pageNumber, pageSize));
      }
      const aiRun = path.match(/^\/accounts\/[^/]+\/ai\/run\/(.+)$/u);
      if (aiRun && method === 'POST')
        return ok({ response: `answer from ${decodeURIComponent(aiRun[1]!)}` });

      // Vectorize: one collection, plus delete.
      if (path.match(/^\/accounts\/[^/]+\/vectorize\/v2\/indexes$/u)) {
        if (method === 'GET') return ok(state.indexes);
        if (method === 'POST') {
          const body = (await request.json()) as { name?: string };
          state.indexes.push({
            name: body.name ?? 'new',
            config: { dimensions: 768, metric: 'cosine' },
          });
          return ok({ name: body.name });
        }
      }
      const index = path.match(/^\/accounts\/[^/]+\/vectorize\/v2\/indexes\/([^/]+)$/u);
      if (index) {
        const name = decodeURIComponent(index[1]!);
        const found = state.indexes.find((entry) => entry.name === name);
        if (method === 'GET') return found ? ok(found) : error(404, 'index not found');
        if (method === 'DELETE') {
          if (!found) return error(404, 'index not found');
          state.indexes = state.indexes.filter((entry) => entry.name !== name);
          return json({ success: true, result: null });
        }
      }

      // DNS: zones page/total_pages and records.
      if (path === '/zones' && method === 'GET')
        return ok(
          page(state.zones, pageNumber, Math.min(pageSize, 50)),
          info(state.zones, pageNumber, Math.min(pageSize, 50)),
        );
      const zone = path.match(/^\/zones\/([^/]+)$/u);
      if (zone) {
        const found = state.zones.find((entry) => entry.id === zone[1]);
        return found ? ok(found) : error(404, 'zone not found');
      }
      const records = path.match(/^\/zones\/([^/]+)\/dns_records(?:\/([^/]+))?$/u);
      if (records) {
        const zoneId = records[1]!;
        const recordId = records[2];
        const rows = (state.dnsRecords[zoneId] ??= []);
        if (method === 'GET') return ok(rows);
        if (method === 'POST') {
          const body = (await request.json()) as { type?: string; name?: string; content?: string };
          const record = {
            id: `record-${rows.length + 1}`,
            type: body.type ?? 'A',
            name: body.name ?? '',
            content: body.content ?? '',
          };
          rows.push(record);
          return ok(record);
        }
        if (method === 'DELETE') {
          const before = rows.length;
          state.dnsRecords[zoneId] = rows.filter((entry) => entry.id !== recordId);
          return state.dnsRecords[zoneId]!.length < before
            ? json({ success: true, result: null })
            : error(404, 'record not found');
        }
      }

      return error(404, `unsupported ${method} ${path}`);
    },
  };
}
