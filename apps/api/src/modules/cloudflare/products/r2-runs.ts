import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type {
  R2AccessKeyRequest,
  R2BucketRun,
  R2BucketRunLaunch,
  R2BucketRunRequest,
} from '@ostia/contracts';
import { createHash, randomUUID } from 'node:crypto';
import type { AuditActor } from '../../../platform/identity/principal';
import { CloudflareApiError } from '../connection/http';
import { CloudflareProductAccess, type CloudflareAccountAccess } from './product-access';
import { CloudflareProductsHttp } from './product-http';
import { R2Access, assertR2Request } from './r2-access';
import { R2_KEY_STORE, type R2KeyStore } from './r2-key-store';
import { R2ProductCatalog, R2PathDisabledError } from './r2-catalog';
import { R2_RUN_STORE, type R2RunRecord, type R2RunStore } from './r2-run-store';

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A create the provider refused outright: no bucket of this Run can exist. */
function isDefiniteCreateRefusal(error: unknown): boolean {
  return (
    error instanceof CloudflareApiError &&
    (error.kind === 'unauthorized' ||
      error.kind === 'forbidden' ||
      error.status === 400 ||
      error.status === 409 ||
      error.status === 422)
  );
}

function publicRun(record: R2RunRecord): R2BucketRun {
  return {
    id: record.id,
    status: record.status,
    account: record.account,
    accountId: record.accountId,
    bucket: record.bucket,
    jurisdiction: record.jurisdiction,
    permission: record.permission,
    label: record.label,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    steps: record.steps,
    bucketCreated: record.bucketCreated,
    ...(record.keyId && { keyId: record.keyId }),
    ...(record.error && { error: record.error }),
  };
}

/**
 * The new-bucket + key Run.
 *
 * Every provider write is preceded by a stored step and its ownership intent,
 * so a failure halfway can be reconciled: the token is found by its recorded
 * intent and revoked, then the bucket is deleted. A Run ends `compensated`
 * only when the provider confirmed both cleanups; otherwise it stays
 * `unresolved` with the evidence, and `reconcile` retries it.
 */
@Injectable()
export class R2BucketRuns {
  constructor(
    private readonly access: CloudflareProductAccess,
    private readonly http: CloudflareProductsHttp,
    private readonly r2: R2Access,
    @Inject(R2_RUN_STORE) private readonly runs: R2RunStore,
    @Inject(R2_KEY_STORE) private readonly keys: R2KeyStore,
    private readonly catalog: R2ProductCatalog,
  ) {}

  async start(
    workspaceId: string,
    actor: AuditActor,
    request: R2BucketRunRequest,
  ): Promise<R2BucketRunLaunch> {
    const path = this.catalog.paths()['new-bucket'];
    if (path.status !== 'enabled')
      throw new R2PathDisabledError(path.reason ?? `The new-bucket path is ${path.status}.`);
    const keyRequest: R2AccessKeyRequest = {
      ...(request.account !== undefined && { account: request.account }),
      bucket: request.bucket,
      jurisdiction: request.jurisdiction,
      permission: request.permission,
      label: request.label,
      expiresAt: request.expiresAt,
    };
    assertR2Request(keyRequest);
    const access = await this.access.resolve(workspaceId, actor, request.account);
    const expiresAt = new Date(request.expiresAt).toISOString();
    const fingerprint = createHash('sha256')
      .update(
        JSON.stringify({
          workspaceId,
          accountId: access.accountId,
          bucket: request.bucket,
          jurisdiction: request.jurisdiction,
          permission: request.permission,
          label: request.label,
          expiresAt,
        }),
      )
      .digest('hex');
    const now = new Date().toISOString();
    const created = await this.runs.create({
      id: randomUUID(),
      workspaceId,
      fingerprint,
      status: 'running',
      account: access.account,
      accountId: access.accountId,
      bucket: request.bucket,
      jurisdiction: request.jurisdiction,
      permission: request.permission,
      label: request.label,
      expiresAt,
      steps: [],
      bucketCreated: false,
      createdAt: now,
      updatedAt: now,
      version: 1,
    });
    if (!created.created) return { run: publicRun(created.record) };

    let run = created.record;
    try {
      // Ownership first: a bucket that already exists is not this Run's to
      // delete, so the Run fails before any provider write (ADR 0012).
      if (await this.bucketExists(access, request)) {
        run = await this.advance(run, 'Bucket', 'Exists', {
          status: 'failed',
          error: 'A bucket with this name already exists in this account',
        });
        return { run: publicRun(run) };
      }
      run = await this.advance(run, 'Bucket', 'Creating');
      try {
        await this.createBucket(access, request);
      } catch (error) {
        if (isDefiniteCreateRefusal(error))
          run = await this.advance(run, 'Bucket', 'Not created', { error: message(error) });
        throw error;
      }
      run = await this.advance(run, 'Bucket', 'Created', { bucketCreated: true });

      const issued = await this.r2.issueFor(
        workspaceId,
        access,
        { ...keyRequest, expiresAt },
        {
          keyId: randomUUID(),
          beforeCreate: async (intent) => {
            run = await this.advance(run, 'Access key', 'Creating', { pendingToken: intent });
          },
        },
      );
      run = await this.advance(run, 'Access key', 'Registered', {
        keyId: issued.key.id,
        tokenId: issued.key.accessKeyId,
        pendingToken: undefined,
        status: 'completed',
      });
      return { run: publicRun(run), credentials: issued.credentials };
    } catch (error) {
      run = await this.advance(run, 'Execution', 'Failed', {
        status: 'compensating',
        error: message(error),
      });
      return { run: publicRun(await this.compensate(access, run)) };
    }
  }

  async get(workspaceId: string, id: string): Promise<R2BucketRun> {
    const record = await this.runs.get(workspaceId, id);
    if (!record) throw new NotFoundException('Run not found');
    return publicRun(record);
  }

  /** Retries compensation for an unresolved Run and records the new outcome. */
  async reconcile(workspaceId: string, actor: AuditActor, id: string): Promise<R2BucketRun> {
    const record = await this.runs.get(workspaceId, id);
    if (!record) throw new NotFoundException('Run not found');
    if (record.status === 'compensated' || record.status === 'failed') return publicRun(record);
    if (record.status === 'completed')
      throw new ConflictException('This Run completed; there is nothing to reconcile');
    const access = await this.access.resolve(workspaceId, actor, record.account);
    if (access.accountId !== record.accountId)
      throw new ConflictException(
        'Reconnect the original Cloudflare account to reconcile this Run',
      );
    return publicRun(await this.compensate(access, record));
  }

  private async advance(
    record: R2RunRecord,
    stage: string,
    outcome: string,
    patch: Omit<Parameters<R2RunStore['update']>[3], 'steps'> = {},
  ): Promise<R2RunRecord> {
    const steps = [...record.steps, { stage, outcome, at: new Date().toISOString() }];
    const updated = await this.runs.update(record.workspaceId, record.id, record.version, {
      ...patch,
      steps,
    });
    if (!updated) throw new ConflictException('The Run changed while it was updating');
    return updated;
  }

  private async compensate(
    access: CloudflareAccountAccess,
    record: R2RunRecord,
  ): Promise<R2RunRecord> {
    let run = await this.advance(record, 'Compensation', 'Started', { status: 'compensating' });
    let clean = true;

    let tokenId = run.tokenId;
    if (!tokenId && run.pendingToken) {
      try {
        const recovered = await this.r2.recoverToken(access, run.pendingToken);
        if (recovered) {
          tokenId = recovered.tokenId;
        } else {
          clean = false;
          run = await this.advance(run, 'Access key', 'Unverified', {
            error: 'Provider token issuance could not be verified',
          });
        }
      } catch (error) {
        clean = false;
        run = await this.advance(run, 'Access key', 'Unverified', { error: message(error) });
      }
    }
    if (tokenId) {
      const outcome = await this.r2.deleteToken(access, tokenId);
      if (outcome === 'confirmed') {
        if (run.keyId)
          await this.keys.updateRevocation(run.workspaceId, run.keyId, {
            revokedAt: new Date().toISOString(),
          });
        run = await this.advance(run, 'Access key', 'Revoked', {
          tokenId: undefined,
          pendingToken: undefined,
        });
      } else {
        clean = false;
        run = await this.advance(run, 'Access key', 'Revoke not confirmed', {
          error: 'Cloudflare did not confirm the key revoke',
        });
      }
    }

    // Only a bucket this Run confirmed it created is deleted: an ambiguous
    // create leaves the Run unresolved instead of risking an existing bucket.
    if (run.bucketCreated) {
      const deleted = await this.deleteBucket(access, run);
      if (deleted) {
        run = await this.advance(run, 'Bucket', 'Deleted', { bucketCreated: false });
      } else {
        clean = false;
        run = await this.advance(run, 'Bucket', 'Delete not confirmed', {
          bucketCreated: true,
          error: 'Cloudflare did not confirm the bucket delete',
        });
      }
    } else if (this.unverifiedBucketCreate(run)) {
      // The create was sent but its answer was ambiguous. The bucket may exist
      // and this Run cannot prove it owns it, so it is never deleted; the Run
      // stays unresolved until the bucket is gone.
      const presence = await this.bucketPresence(access, run);
      if (presence === 'absent') {
        run = await this.advance(run, 'Bucket', 'Absent');
      } else {
        clean = false;
        run = await this.advance(run, 'Bucket', presence === 'present' ? 'Unverified' : 'Unknown', {
          error:
            presence === 'present'
              ? 'The bucket exists but this Run never confirmed creating it; it was left in place'
              : 'The bucket state could not be read; compensation stays pending',
        });
      }
    }

    run = await this.advance(run, 'Compensation', clean ? 'Confirmed' : 'Unresolved', {
      status: clean ? 'compensated' : 'unresolved',
    });
    return run;
  }

  private jurisdictionInit(run: Pick<R2BucketRun, 'jurisdiction'>): RequestInit {
    return run.jurisdiction === 'default'
      ? {}
      : { headers: { 'cf-r2-jurisdiction': run.jurisdiction } };
  }

  private async createBucket(
    access: CloudflareAccountAccess,
    request: R2BucketRunRequest,
  ): Promise<void> {
    await this.http.request(
      access,
      `/accounts/${access.accountId}/r2/buckets`,
      'Cloudflare R2 bucket create',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(request.jurisdiction === 'default'
            ? {}
            : { 'cf-r2-jurisdiction': request.jurisdiction }),
        },
        body: JSON.stringify({ name: request.bucket }),
      },
    );
  }

  private async bucketExists(
    access: CloudflareAccountAccess,
    run: Pick<R2BucketRun, 'bucket' | 'jurisdiction'>,
  ): Promise<boolean> {
    return (await this.bucketPresence(access, run)) === 'present';
  }

  /** Whether the bucket is there, gone, or the provider did not answer clearly. */
  private async bucketPresence(
    access: CloudflareAccountAccess,
    run: Pick<R2BucketRun, 'bucket' | 'jurisdiction'>,
  ): Promise<'present' | 'absent' | 'unknown'> {
    try {
      await this.http.request(
        access,
        `/accounts/${access.accountId}/r2/buckets/${encodeURIComponent(run.bucket)}`,
        'Cloudflare R2 bucket lookup',
        this.jurisdictionInit(run),
      );
      return 'present';
    } catch (error) {
      return error instanceof CloudflareApiError && error.status === 404 ? 'absent' : 'unknown';
    }
  }

  private async deleteBucket(access: CloudflareAccountAccess, run: R2RunRecord): Promise<boolean> {
    try {
      await this.http.request(
        access,
        `/accounts/${access.accountId}/r2/buckets/${encodeURIComponent(run.bucket)}`,
        'Cloudflare R2 bucket delete',
        { method: 'DELETE', ...this.jurisdictionInit(run) },
      );
      return true;
    } catch (error) {
      // A 404 is already-gone: the provider confirmed there is nothing left.
      return error instanceof CloudflareApiError && error.status === 404;
    }
  }

  /**
   * A bucket create whose answer was ambiguous: the Run recorded the attempt
   * but never the ownership confirmation. Driven by the stored steps so a
   * reconcile after a restart reaches the same conclusion.
   */
  private unverifiedBucketCreate(record: R2RunRecord): boolean {
    if (record.bucketCreated) return false;
    const bucketSteps = record.steps.filter(({ stage }) => stage === 'Bucket');
    if (bucketSteps.some(({ outcome }) => outcome === 'Exists' || outcome === 'Not created'))
      return false;
    return bucketSteps.some(({ outcome }) => outcome === 'Creating');
  }
}
