import { describe, expect, test } from 'bun:test';
import type { CredentialAdapter, Credentials } from '../../credentials/credentials';
import { WorkersAiAdapter } from './cloudflare-workers-ai.adapter';

function credentials(values: Credentials): Pick<CredentialAdapter, 'get'> {
  return { get: () => values };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const CLOUDFLARE_OK = {
  cloudflareApiToken: 'fake-cloudflare-token',
  cloudflareAccountId: '023e105f4ecef8ad9ca31a8372d0c353',
};

/** One Workers AI model as the search endpoint returns it, trimmed to the fields adapters read. */
const MODELS = [
  {
    id: 'c329a1f9-323d-4e91-b2aa-582dd4188d34',
    name: '@cf/meta/llama-3.1-8b-instruct',
    description: 'Fast text generation model',
    task: { id: 'c329a1f9-323d-4e91-b2aa-582dd4188d34', name: 'Text Generation' },
    source: 1,
    created_at: '2024-07-23 10:00:00.000',
  },
  {
    id: '0137cdcf-162a-4108-94f2-1ca59e8c65ee',
    name: '@cf/baai/bge-m3',
    description: 'Multi-Functionality, Multi-Linguality embeddings model.',
    task: { id: '0137cdcf-162a-4108-94f2-1ca59e8c65ee', name: 'Text Embeddings' },
    source: 1,
    created_at: '2024-05-22 19:27:09.781',
  },
];

describe('WorkersAiAdapter', () => {
  test('lists Workers AI models with a Bearer token and follows the pages', async () => {
    const urls: string[] = [];
    // Page 2 repeats a page-1 model: it must not be listed twice.
    const pageTwo = [MODELS[1], { ...MODELS[0], name: '@cf/meta/llama-3.1-8b-instruct-dup' }];
    const adapter = new WorkersAiAdapter({
      credentials: credentials(CLOUDFLARE_OK),
      fetch: async (input) => {
        const url = String(input);
        urls.push(url);
        const page = Number(new URL(url).searchParams.get('page'));
        const result = page === 1 ? MODELS : pageTwo;
        return json({
          success: true,
          errors: [],
          messages: [],
          result,
          result_info: {
            page,
            per_page: 100,
            count: result.length,
            total_count: 3,
            total_pages: 2,
          },
        });
      },
    });

    expect(await adapter.inventory()).toMatchObject({
      resources: [
        {
          id: 'c329a1f9-323d-4e91-b2aa-582dd4188d34',
          kind: 'workers-ai-model',
          name: '@cf/meta/llama-3.1-8b-instruct',
        },
        {
          id: '0137cdcf-162a-4108-94f2-1ca59e8c65ee',
          kind: 'workers-ai-model',
          name: '@cf/baai/bge-m3',
        },
      ],
      headroom: 'unknown',
    });
    // Both pages were requested, in order.
    expect(urls).toEqual([
      'https://api.cloudflare.com/client/v4/accounts/023e105f4ecef8ad9ca31a8372d0c353/ai/models/search?page=1&per_page=100',
      'https://api.cloudflare.com/client/v4/accounts/023e105f4ecef8ad9ca31a8372d0c353/ai/models/search?page=2&per_page=100',
    ]);
    expect(adapter.provider).toBe('cloudflare');
    expect(adapter.capability).toBe('ai');
  });

  test('stops after the last page when total_pages is reached', async () => {
    const urls: string[] = [];
    const adapter = new WorkersAiAdapter({
      credentials: credentials(CLOUDFLARE_OK),
      fetch: async (input) => {
        urls.push(String(input));
        return json({
          success: true,
          errors: [],
          messages: [],
          result: MODELS,
          result_info: { page: 1, per_page: 100, count: 2, total_count: 2, total_pages: 1 },
        });
      },
    });

    await adapter.inventory();

    expect(urls).toHaveLength(1);
  });

  test('a missing credential is a clear not-configured error, not an empty success', async () => {
    const adapter = new WorkersAiAdapter({
      credentials: credentials({ cloudflareApiToken: 'fake-cloudflare-token' }),
      fetch: async () => {
        throw new Error('the network must not be touched');
      },
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /cloudflare is not configured for "ai": missing cloudflareAccountId/,
    );
  });

  test('a Provider error surfaces the status and the messages', async () => {
    const adapter = new WorkersAiAdapter({
      credentials: credentials(CLOUDFLARE_OK),
      fetch: async () =>
        json(
          {
            success: false,
            errors: [{ code: 10000, message: 'Authentication error' }],
            messages: [],
            result: null,
          },
          403,
        ),
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /Cloudflare Workers AI model search failed with 403 .*: 10000 Authentication error/,
    );
  });

  test('act() runs the default text model with the prompt and returns the text', async () => {
    const requests: {
      url: string;
      method?: string;
      authorization: string | null;
      body: unknown;
    }[] = [];
    const adapter = new WorkersAiAdapter({
      credentials: credentials(CLOUDFLARE_OK),
      fetch: async (input, init) => {
        requests.push({
          url: String(input),
          method: init?.method,
          authorization: new Headers(init?.headers).get('authorization'),
          body: init?.body === undefined ? undefined : JSON.parse(String(init.body)),
        });
        return json({
          result: { response: 'Hello from Llama' },
          success: true,
          errors: [],
          messages: [],
        });
      },
    });

    expect(await adapter.act?.({ prompt: 'Say hello' })).toEqual({
      detail: { model: '@cf/meta/llama-3.1-8b-instruct', response: 'Hello from Llama' },
    });
    expect(requests).toEqual([
      {
        url:
          'https://api.cloudflare.com/client/v4/accounts/023e105f4ecef8ad9ca31a8372d0c353/ai/run/' +
          '%40cf/meta/llama-3.1-8b-instruct',
        method: 'POST',
        authorization: 'Bearer fake-cloudflare-token',
        body: { prompt: 'Say hello' },
      },
    ]);
  });

  test('act() runs the model the caller names', async () => {
    const urls: string[] = [];
    const adapter = new WorkersAiAdapter({
      credentials: credentials(CLOUDFLARE_OK),
      fetch: async (input) => {
        urls.push(String(input));
        return json({ result: { response: 'ok' }, success: true, errors: [], messages: [] });
      },
    });

    expect(
      await adapter.act?.({ prompt: 'hi', model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast' }),
    ).toMatchObject({ detail: { model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast' } });
    expect(urls).toEqual([
      'https://api.cloudflare.com/client/v4/accounts/023e105f4ecef8ad9ca31a8372d0c353/ai/run/%40cf/meta/llama-3.3-70b-instruct-fp8-fast',
    ]);
  });

  test('act() rejects a model that tries to escape the path', async () => {
    const urls: string[] = [];
    const adapter = new WorkersAiAdapter({
      credentials: credentials(CLOUDFLARE_OK),
      fetch: async (input) => {
        urls.push(String(input));
        return json({ result: { response: 'ok' }, success: true, errors: [], messages: [] });
      },
    });

    await expect(
      adapter.act?.({ prompt: 'hi', model: '../../accounts/other/ai/run/x' }),
    ).rejects.toThrow(
      /the ai model "\.\.\/\.\.\/accounts\/other\/ai\/run\/x" is not a valid path segment/,
    );
    expect(urls).toEqual([]);
  });

  test('act() encodes a model name with special characters', async () => {
    const urls: string[] = [];
    const adapter = new WorkersAiAdapter({
      credentials: credentials(CLOUDFLARE_OK),
      fetch: async (input) => {
        urls.push(String(input));
        return json({ result: { response: 'ok' }, success: true, errors: [], messages: [] });
      },
    });

    await adapter.act?.({ prompt: 'hi', model: '@cf/meta/llama 3' });

    expect(urls).toEqual([
      'https://api.cloudflare.com/client/v4/accounts/023e105f4ecef8ad9ca31a8372d0c353/ai/run/%40cf/meta/llama%203',
    ]);
  });

  test('act() without a prompt is a clear error and never touches the network', async () => {
    const adapter = new WorkersAiAdapter({
      credentials: credentials(CLOUDFLARE_OK),
      fetch: async () => {
        throw new Error('the network must not be touched');
      },
    });

    await expect(adapter.act?.({})).rejects.toThrow(/ai act\(\) needs a non-empty prompt/);
  });

  test('act() without credentials is a clear not-configured error', async () => {
    const adapter = new WorkersAiAdapter({
      credentials: credentials({ cloudflareApiToken: 'fake-cloudflare-token' }),
      fetch: async () => {
        throw new Error('the network must not be touched');
      },
    });

    await expect(adapter.act?.({ prompt: 'hello' })).rejects.toThrow(
      /cloudflare is not configured for "ai": missing cloudflareAccountId/,
    );
  });

  test('act() surfaces a Provider error with its status and messages', async () => {
    const adapter = new WorkersAiAdapter({
      credentials: credentials(CLOUDFLARE_OK),
      fetch: async () =>
        json(
          {
            success: false,
            errors: [{ code: 3006, message: 'Quota exceeded' }],
            messages: [],
            result: null,
          },
          429,
        ),
    });

    await expect(adapter.act?.({ prompt: 'hello' })).rejects.toThrow(
      /Cloudflare Workers AI run failed with 429 .*: 3006 Quota exceeded/,
    );
  });

  test('act() treats a missing response text as an error, not an empty success', async () => {
    const adapter = new WorkersAiAdapter({
      credentials: credentials(CLOUDFLARE_OK),
      fetch: async () => json({ result: {}, success: true, errors: [], messages: [] }),
    });

    await expect(adapter.act?.({ prompt: 'hello' })).rejects.toThrow(
      /Cloudflare Workers AI run failed: the answer held no response text/,
    );
  });
});
