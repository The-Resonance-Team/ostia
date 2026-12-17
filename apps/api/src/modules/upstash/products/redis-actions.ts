import { Injectable } from '@nestjs/common';
import type { UpstashRedisActionRequest, UpstashRedisActionResult } from '@ostia/contracts';
import type { UpstashAccountDocument } from '../connection/account';
import { UpstashConnectionError } from '../connection/errors';
import { upstashDataCommand, type UpstashFetch } from '../connection/http';

export type UpstashRedisActionOptions = {
  readonly fetch?: UpstashFetch;
  readonly timeoutMs?: number;
};

/**
 * Redis commands on the data plane.
 *
 * The Bearer token is the Account's REST token and is only sent to the host it
 * was stored for: a request naming another endpoint is refused rather than
 * leaking the token to it.
 */
@Injectable()
export class UpstashRedisActions {
  private readonly fetchImpl: UpstashFetch;
  private readonly timeoutMs: number;

  constructor(options: UpstashRedisActionOptions = {}) {
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  async act(
    document: UpstashAccountDocument,
    request: UpstashRedisActionRequest,
  ): Promise<UpstashRedisActionResult> {
    const data = document.data;
    if (data === undefined)
      throw new UpstashConnectionError(
        'Connect the Redis REST URL and token before running a command.',
      );
    if (
      request.endpoint !== undefined &&
      request.endpoint !== '' &&
      request.endpoint.replace(/^https?:\/\//u, '').replace(/\/+$/u, '') !== data.endpoint
    )
      throw new UpstashConnectionError(
        `The REST token belongs to ${data.endpoint}; connect that database instead.`,
      );
    if (typeof request.key !== 'string' || request.key === '')
      throw new UpstashConnectionError('Enter a key.');
    if (request.action !== 'get' && request.action !== 'set' && request.action !== 'delete')
      throw new UpstashConnectionError('Choose get, set or delete.');
    if (request.action === 'set' && typeof request.value !== 'string')
      throw new UpstashConnectionError('Enter a value for a set.');
    const path =
      request.action === 'set'
        ? `set/${encodeURIComponent(request.key)}`
        : request.action === 'get'
          ? `get/${encodeURIComponent(request.key)}`
          : `del/${encodeURIComponent(request.key)}`;
    const answer = await upstashDataCommand<string | number | null>({
      fetchImpl: this.fetchImpl,
      endpoint: data.endpoint,
      token: data.token,
      path,
      command: request.action === 'set' ? 'SET' : request.action === 'get' ? 'GET' : 'DEL',
      operation: `Upstash Redis ${request.action}`,
      service: 'redis',
      timeoutMs: this.timeoutMs,
      ...(request.action === 'set' ? { body: request.value } : {}),
    });
    return {
      endpoint: data.endpoint,
      key: request.key,
      action: request.action,
      result: answer.result ?? null,
      delivery: `${data.endpoint}/${request.key}`,
    };
  }
}
