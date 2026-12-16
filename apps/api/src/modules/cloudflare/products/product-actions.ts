import { BadRequestException, Injectable } from '@nestjs/common';
import type {
  CloudflareActionRequest,
  CloudflareActionResult,
  CloudflareProductId,
} from '@ostia/contracts';
import type { AuditActor } from '../../../platform/identity/principal';
import { CloudflareProductAccess } from './product-access';
import { CloudflareProductsHttp } from './product-http';

const JSON_HEADERS = { 'content-type': 'application/json' } as const;

function segment(value: string): string {
  return encodeURIComponent(value);
}

function inputOf(request: CloudflareActionRequest): Readonly<Record<string, unknown>> {
  return request.input ?? {};
}

function requiredText(
  input: Readonly<Record<string, unknown>>,
  field: string,
): string {
  const value = input[field];
  if (typeof value !== 'string' || value.trim() === '')
    throw new BadRequestException(`${field} is required`);
  return value;
}

function resourceOf(request: CloudflareActionRequest): string {
  if (typeof request.resourceId !== 'string' || request.resourceId === '')
    throw new BadRequestException('resourceId is required');
  return request.resourceId;
}

/**
 * The actions each product owns.
 *
 * The shapes differ on purpose: D1 and KV create by name, Workers AI runs a
 * model, DNS acts on a record inside a zone. Each action is validated here and
 * then sent to that product's own endpoint; nothing is generalized past what
 * the provider actually accepts.
 */
@Injectable()
export class CloudflareProductActions {
  constructor(
    private readonly access: CloudflareProductAccess,
    private readonly http: CloudflareProductsHttp,
  ) {}

  async run(
    workspaceId: string,
    actor: AuditActor,
    product: CloudflareProductId,
    request: CloudflareActionRequest,
  ): Promise<CloudflareActionResult> {
    const access = await this.access.resolve(workspaceId, actor);
    const root = `/accounts/${access.accountId}`;
    const input = inputOf(request);
    const send = async (
      path: string,
      operation: string,
      init: RequestInit = {},
    ): Promise<unknown> => (await this.http.request<unknown>(access, path, operation, init)).result;

    switch (product) {
      case 'r2':
        throw new BadRequestException(
          'R2 actions run through /cloudflare/products/r2: policy, keys and bucket Runs.',
        );
      case 'd1': {
        if (request.action === 'create')
          return {
            product,
            action: request.action,
            detail: await send(`${root}/d1/database`, 'D1 database create', {
              method: 'POST',
              headers: JSON_HEADERS,
              body: JSON.stringify({ name: requiredText(input, 'name') }),
            }),
          };
        if (request.action === 'delete')
          return {
            product,
            action: request.action,
            detail: await send(
              `${root}/d1/database/${segment(resourceOf(request))}`,
              'D1 database delete',
              { method: 'DELETE' },
            ),
          };
        break;
      }
      case 'kv': {
        if (request.action === 'create')
          return {
            product,
            action: request.action,
            detail: await send(`${root}/storage/kv/namespaces`, 'KV namespace create', {
              method: 'POST',
              headers: JSON_HEADERS,
              body: JSON.stringify({ title: requiredText(input, 'title') }),
            }),
          };
        if (request.action === 'delete')
          return {
            product,
            action: request.action,
            detail: await send(
              `${root}/storage/kv/namespaces/${segment(resourceOf(request))}`,
              'KV namespace delete',
              { method: 'DELETE' },
            ),
          };
        break;
      }
      case 'queues': {
        if (request.action === 'create')
          return {
            product,
            action: request.action,
            detail: await send(`${root}/queues`, 'Queue create', {
              method: 'POST',
              headers: JSON_HEADERS,
              body: JSON.stringify({ queue_name: requiredText(input, 'queue_name') }),
            }),
          };
        if (request.action === 'delete')
          return {
            product,
            action: request.action,
            detail: await send(`${root}/queues/${segment(resourceOf(request))}`, 'Queue delete', {
              method: 'DELETE',
            }),
          };
        break;
      }
      case 'workers': {
        if (request.action === 'delete')
          return {
            product,
            action: request.action,
            detail: await send(
              `${root}/workers/scripts/${segment(resourceOf(request))}`,
              'Worker script delete',
              { method: 'DELETE' },
            ),
          };
        break;
      }
      case 'workers-ai': {
        if (request.action === 'run') {
          const model = request.resourceId ?? requiredText(input, 'model');
          return {
            product,
            action: request.action,
            detail: await send(`${root}/ai/run/${segment(model)}`, 'Workers AI run', {
              method: 'POST',
              headers: JSON_HEADERS,
              body: JSON.stringify({ prompt: requiredText(input, 'prompt') }),
            }),
          };
        }
        break;
      }
      case 'vectorize': {
        if (request.action === 'create')
          return {
            product,
            action: request.action,
            detail: await send(`${root}/vectorize/v2/indexes`, 'Vectorize index create', {
              method: 'POST',
              headers: JSON_HEADERS,
              body: JSON.stringify({
                name: requiredText(input, 'name'),
                ...(typeof input.description === 'string' && { description: input.description }),
                config: {
                  dimensions: Number(input.dimensions ?? 768),
                  ...(typeof input.metric === 'string' && { metric: input.metric }),
                },
              }),
            }),
          };
        if (request.action === 'delete')
          return {
            product,
            action: request.action,
            detail: await send(
              `${root}/vectorize/v2/indexes/${segment(resourceOf(request))}`,
              'Vectorize index delete',
              { method: 'DELETE' },
            ),
          };
        break;
      }
      case 'dns': {
        const zone = segment(resourceOf(request));
        if (request.action === 'create-record')
          return {
            product,
            action: request.action,
            detail: await send(`/zones/${zone}/dns_records`, 'DNS record create', {
              method: 'POST',
              headers: JSON_HEADERS,
              body: JSON.stringify({
                type: requiredText(input, 'type'),
                name: requiredText(input, 'name'),
                content: requiredText(input, 'content'),
                ...(input.ttl !== undefined && { ttl: Number(input.ttl) }),
                ...(input.proxied !== undefined && { proxied: input.proxied === true }),
              }),
            }),
          };
        if (request.action === 'delete-record')
          return {
            product,
            action: request.action,
            detail: await send(
              `/zones/${zone}/dns_records/${segment(requiredText(input, 'recordId'))}`,
              'DNS record delete',
              { method: 'DELETE' },
            ),
          };
        break;
      }
    }
    throw new BadRequestException(`${product} does not support action ${request.action}`);
  }
}
