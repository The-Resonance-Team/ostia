import {
  type CloudflareAuth,
  cloudflareAuth,
  cloudflareFetch,
  confirmCloudflareAccess,
} from '../../credentials/cloudflare-auth';
import { inventoryMetadata } from '../inventory-metadata';
import type { AccountName, CredentialAdapter } from '../../credentials/credentials';
import type {
  ActInput,
  ActResult,
  CapabilityAdapter,
  InventoryReport,
  InventoryResource,
} from '../../providers/capability-adapter';
import { requireCredentials } from '../credentials';
import { cloudflarePage, cloudflarePages, pathSegment, type FetchLike } from '../http';

/** The Cloudflare API root. */
export const CLOUDFLARE_API_BASE = 'https://api.cloudflare.com/client/v4';

/** One Workers AI model as `GET /ai/models/search` returns it. */
type WorkersAiModel = {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly task?: { readonly name?: string };
  readonly source?: number;
  readonly created_at?: string;
};

export type WorkersAiOptions = {
  /** Yields the Credential fields; throws when a Capability is unconfigured. */
  readonly credentials: Pick<CredentialAdapter, 'get'>;
  /** Injectable for tests; defaults to the global fetch. */
  readonly fetch?: FetchLike;
};

/** The page size the model search requests (the endpoint caps it at 100). */
const PER_PAGE = 100;

/**
 * The text-generation model act() runs when the caller names none:
 * Workers AI's fast Llama 3.1 8B instruct model.
 */
export const DEFAULT_TEXT_MODEL = '@cf/meta/llama-3.1-8b-instruct';

/** One `POST /ai/run/{model}` answer: `result.response` holds the text. */
type WorkersAiRun = {
  readonly result?: { readonly response?: string };
};

/**
 * Workers AI models in one Cloudflare account (Capability `ai`).
 *
 * Credentials: `cloudflareApiToken` and `cloudflareAccountId`.
 * Endpoint: `GET /accounts/{account_id}/ai/models/search` against
 * `https://api.cloudflare.com/client/v4` with a Bearer token, following
 * `result_info` pages.
 * Headroom is `'unknown'`: the free 10,000 Neurons/day allowance has no
 * usage endpoint, only the dashboard.
 * https://docs.cf-api-docs.workers.dev/api/ai/models/methods/list/
 */
export class WorkersAiAdapter implements CapabilityAdapter {
  readonly provider = 'cloudflare' as const;
  readonly capability = 'ai' as const;

  private readonly credentials: Pick<CredentialAdapter, 'get'>;
  private readonly fetchImpl: FetchLike;

  constructor({ credentials, fetch: fetchImpl }: WorkersAiOptions) {
    this.credentials = credentials;
    this.fetchImpl = fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  }

  async inventory(account?: AccountName): Promise<InventoryReport> {
    const credentials = this.credentials.get(this.capability, account);
    const { cloudflareAccountId } = requireCredentials(
      credentials,
      this.provider,
      this.capability,
      ['cloudflareApiToken', 'cloudflareAccountId'],
    );

    return cloudflarePages(
      cloudflareAuth(credentials),
      (auth) => this.list(cloudflareAccountId, auth),
      'Cloudflare Workers AI model search',
    );
  }

  private async list(cloudflareAccountId: string, auth: CloudflareAuth): Promise<InventoryReport> {
    const resources: InventoryResource[] = [];
    const seen = new Set<string>();
    for (let pageNum = 1; ; pageNum += 1) {
      const url = new URL(
        `${CLOUDFLARE_API_BASE}/accounts/${cloudflareAccountId}/ai/models/search`,
      );
      url.searchParams.set('page', String(pageNum));
      url.searchParams.set('per_page', String(PER_PAGE));

      const page = await cloudflarePage<readonly WorkersAiModel[]>(
        this.fetchImpl,
        url.toString(),
        auth,
        'Cloudflare Workers AI model search',
      );
      const models = page.result.filter((model) => !seen.has(model.id));
      for (const model of models) seen.add(model.id);
      resources.push(
        ...models.map((model) => ({
          id: model.id,
          kind: 'workers-ai-model',
          name: model.name,
          ...inventoryMetadata({
            Description: model.description,
            Task: model.task?.name,
            Source: model.source,
            Created: model.created_at,
          }),
        })),
      );

      const info = page.resultInfo;
      const totalPages = info?.total_pages;
      if (page.result.length === 0 || models.length === 0) break;
      if (totalPages !== undefined && pageNum >= totalPages) break;
      if (totalPages === undefined && (info?.per_page ?? 0) > page.result.length) break;
    }

    return { resources, headroom: 'unknown' };
  }

  /**
   * Runs one text-generation prompt: `POST /ai/run/{model}`
   * with `{ prompt }`; the detail holds the model and the response text.
   * https://developers.cloudflare.com/workers-ai/get-started/rest-api/
   */
  async act(input: ActInput, account?: AccountName): Promise<ActResult> {
    const credentials = this.credentials.get(this.capability, account);
    const { cloudflareAccountId } = requireCredentials(
      credentials,
      this.provider,
      this.capability,
      ['cloudflareApiToken', 'cloudflareAccountId'],
    );
    const prompt = input.prompt;
    if (typeof prompt !== 'string' || prompt.trim() === '') {
      throw new Error('ai act() needs a non-empty prompt');
    }
    const model =
      typeof input.model === 'string' && input.model !== '' ? input.model : DEFAULT_TEXT_MODEL;

    // The model names a path segment: encode it and reject a path escape.
    const url = `${CLOUDFLARE_API_BASE}/accounts/${cloudflareAccountId}/ai/run/${pathSegment(model, 'the ai model')}`;
    const response = await cloudflareFetch(
      this.fetchImpl,
      cloudflareAuth(credentials),
      'Cloudflare Workers AI run',
      (cloudflareApiToken) => [
        url,
        {
          method: 'POST',
          headers: {
            authorization: `Bearer ${cloudflareApiToken}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ prompt }),
        },
      ],
    );
    const body = await cloudflareRun<WorkersAiRun>(response, 'Cloudflare Workers AI run');
    confirmCloudflareAccess(response);
    const text = body.result?.response;
    if (typeof text !== 'string') {
      throw new Error('Cloudflare Workers AI run failed: the answer held no response text');
    }
    return { detail: { model, response: text } };
  }
}

/**
 * Parse one Workers AI run answer, surfacing the status and the Provider's own
 * error messages - never a silent empty result.
 */
async function cloudflareRun<T>(response: Response, operation: string): Promise<T> {
  const body = (await response.json().catch(() => undefined)) as
    | (T & {
        readonly success?: boolean;
        readonly errors?: readonly { readonly code?: number; readonly message?: string }[];
      })
    | undefined;
  const errors = body?.errors
    ?.map(({ code, message }) => [code, message].filter((part) => part !== undefined).join(' '))
    .join('; ');
  if (!response.ok || body === undefined || body.success === false) {
    throw new Error(
      `${operation} failed with ${response.status} ${response.statusText}: ${errors || 'no error message'}`,
    );
  }
  return body;
}
