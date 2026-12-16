import { controlApiUrl, requestTimeoutMs } from './config';

import type {
  ActRequest,
  ActRouteResult as ActResult,
  NotifyRequest,
  NotifyResult,
  ProviderInventoryEntry as Provider,
  ProvisionRequest,
  ProvisionResult,
  ProvisionRouteResult,
  RoutingDecision,
  WhoamiField,
  WhoamiResponse as WhoamiResult,
} from '@ostia/contracts';

// The wire types are the shared contract (packages/control-contracts).
export type {
  ActRequest,
  ActResult,
  NotifyRequest,
  NotifyResult,
  Provider,
  ProvisionRequest,
  ProvisionResult,
  ProvisionRouteResult,
  RoutingDecision,
  WhoamiField,
  WhoamiResult,
};

/** The \`GET /whoami\` query: one Account's masked identity. */
export type WhoamiRequest = {
  readonly provider: string;
  readonly capability: string;
  readonly account?: string;
};

/**
 * The control API over HTTP.
 *
 * Every tool calls the API rather than reaching a Provider itself, so the MCP
 * adapter holds no credentials and inherits the API's routing and redaction.
 * A non-2xx answer is an error carrying the API's own message.
 */
export class ControlApiClient {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(
    baseUrl: string = controlApiUrl(),
    timeoutMs: number = requestTimeoutMs(),
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    this.baseUrl = baseUrl.replace(/\/+$/u, '');
    this.timeoutMs = timeoutMs;
  }

  /** `GET /providers`: the Provider inventory. */
  providers(): Promise<Provider[]> {
    return this.request<Provider[]>('GET', '/providers');
  }

  /** `GET /network/config`: the Provider network settings, without secrets. */
  networkConfig(): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>('GET', '/network/config');
  }

  /** `POST /notify`: send a notification through the routed Provider. */
  notify(request: NotifyRequest): Promise<NotifyResult> {
    return this.request<NotifyResult>('POST', '/notify', request);
  }

  /** `POST /act`: run one Act depth for a Capability through the routed Provider. */
  act(request: ActRequest): Promise<ActResult> {
    return this.request<ActResult>('POST', '/act', request);
  }

  /** `POST /provision`: create or destroy one resource through a Provider's Provision depth. */
  provision(request: ProvisionRequest): Promise<ProvisionRouteResult> {
    return this.request<ProvisionRouteResult>('POST', '/provision', request);
  }

  /** `GET /whoami`: one Account's identity and field state, masked. */
  whoami(request: WhoamiRequest): Promise<WhoamiResult> {
    const params = new URLSearchParams({
      provider: request.provider,
      capability: request.capability,
    });
    if (request.account !== undefined) params.set('account', request.account);
    return this.request<WhoamiResult>('GET', `/whoami?${params.toString()}`);
  }

  /** `GET /decisions?limit=`: the decision log, newest first. */
  decisions(limit?: number): Promise<RoutingDecision[]> {
    const query = limit === undefined ? '' : `?limit=${limit}`;
    return this.request<RoutingDecision[]>('GET', `/decisions${query}`);
  }

  analytics(filters: Record<string, string | undefined>) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(filters)) if (value) query.set(key, value);
    return this.request<import('@ostia/contracts').AnalyticsReport>(
      'GET',
      `/analytics?${query}`,
    );
  }

  private async request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const headers = new Headers();
    if (body !== undefined) headers.set('content-type', 'application/json');
    const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const text = await response.text();
    if (!response.ok) {
      throw new Error(`${method} ${path} → ${response.status}: ${errorMessage(text)}`);
    }
    return (text === '' ? undefined : JSON.parse(text)) as T;
  }
}

/** The API's `message` field when the error body has one, else the body itself. */
function errorMessage(text: string): string {
  try {
    const body: unknown = JSON.parse(text);
    if (typeof body === 'object' && body !== null && 'message' in body) {
      const message = (body as { message: unknown }).message;
      return Array.isArray(message) ? message.join('; ') : String(message);
    }
  } catch {
    // Not JSON: fall through to the raw text.
  }
  return text.slice(0, 500) || 'no response body';
}
