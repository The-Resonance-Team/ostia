import { Injectable } from '@nestjs/common';
import type {
  SupabaseActionName,
  SupabaseActionResult,
  SupabaseActionRequest,
} from '@ostia/contracts';
import type { SupabaseAccountDocument } from '../account';
import { SupabaseConnectionError } from '../errors';
import { supabaseStorage, type SupabaseFetch } from '../http';

export type SupabaseActionAvailability = {
  readonly action: SupabaseActionName;
  readonly supported: boolean;
  readonly reason?: string;
};

/** A storage bucket name as Supabase accepts it. */
const BUCKET_NAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/u;

/**
 * What a Supabase action may do.
 *
 * Bucket provisioning is a baseline handler (with the storage service key);
 * object reads, writes and deletes and function invocation stay
 * configuration-only because no verified contract exists for them.
 */
export const SUPABASE_ACTION_AVAILABILITY: readonly SupabaseActionAvailability[] = [
  { action: 'create-bucket', supported: true },
  { action: 'delete-bucket', supported: true },
  {
    action: 'read-object',
    supported: false,
    reason: 'Supabase object read is configuration-only: no verified handler exists.',
  },
  {
    action: 'write-object',
    supported: false,
    reason: 'Supabase object write is configuration-only: no verified handler exists.',
  },
  {
    action: 'delete-object',
    supported: false,
    reason: 'Supabase object delete is configuration-only: no verified handler exists.',
  },
  {
    action: 'invoke-function',
    supported: false,
    reason: 'Supabase function invocation is configuration-only: no verified handler exists.',
  },
];

export type SupabaseActionOptions = {
  readonly fetch?: SupabaseFetch;
  readonly timeoutMs?: number;
};

/** One Supabase action, dispatched by name; unsupported names explain themselves. */
@Injectable()
export class SupabaseActions {
  private readonly fetchImpl: SupabaseFetch;
  private readonly timeoutMs: number;

  constructor(options: SupabaseActionOptions = {}) {
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  async act(
    document: SupabaseAccountDocument,
    request: SupabaseActionRequest,
  ): Promise<SupabaseActionResult> {
    const availability = SUPABASE_ACTION_AVAILABILITY.find(
      ({ action }) => action === request.action,
    );
    if (availability === undefined)
      throw new SupabaseConnectionError(`Unknown Supabase action "${String(request.action)}".`);
    if (!availability.supported)
      return {
        action: request.action,
        supported: false,
        ...(availability.reason === undefined ? {} : { reason: availability.reason }),
      };
    const serviceKey = document.storageServiceKey;
    if (serviceKey === undefined)
      throw new SupabaseConnectionError(
        'Connect the storage service key before provisioning a bucket.',
      );
    const bucket = request.bucket;
    if (typeof bucket !== 'string' || !BUCKET_NAME_PATTERN.test(bucket))
      throw new SupabaseConnectionError('Enter a valid bucket name.');
    const create = request.action === 'create-bucket';
    const path = create ? '/bucket' : `/bucket/${encodeURIComponent(bucket)}`;
    let status: number;
    try {
      const response = await supabaseStorage({
        fetchImpl: this.fetchImpl,
        projectRef: document.scope.projectRef,
        serviceKey,
        path,
        operation: `Supabase bucket ${create ? 'create' : 'delete'}`,
        surface: 'storage',
        timeoutMs: this.timeoutMs,
        init: {
          method: create ? 'POST' : 'DELETE',
          ...(create ? { body: JSON.stringify({ id: bucket, name: bucket, public: false }) } : {}),
        },
      });
      status = response.status;
    } catch (error) {
      // A delete of an absent bucket is already the requested state.
      if (!create && error instanceof Error && /failed with 404/u.test(error.message))
        return { action: request.action, supported: true, detail: { bucket, alreadyAbsent: true } };
      throw error;
    }
    return {
      action: request.action,
      supported: true,
      detail: { bucket, status },
    };
  }
}
