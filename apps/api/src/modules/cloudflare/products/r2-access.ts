import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  R2AccessKeyIssued,
  R2AccessKeyRequest,
  R2AccessKeySummary,
  R2BucketPolicy,
  R2GrantState,
  R2Jurisdiction,
  R2KeyPermission,
  R2KeyRotationRequest,
} from '@ostia/contracts';
import { createHash, randomUUID } from 'node:crypto';
import { AuditLog, type AuditEventInput } from '../../../platform/audit/audit-log';
import type { AuditActor } from '../../../platform/identity/principal';
import { CloudflareApiError, isCloudflarePermissionRejection } from '../connection/http';
import { CloudflareProductAccess, type CloudflareAccountAccess } from './product-access';
import { CloudflareProductsHttp } from './product-http';
import {
  R2_KEY_STORE,
  type R2KeyRecord,
  type R2KeyStore,
  type R2TokenIntent,
  type R2TokenIntentRecord,
} from './r2-key-store';

/** The permission group Cloudflare grants for each R2 key permission. */
const PERMISSION_GROUPS: Readonly<Record<R2KeyPermission, string>> = {
  read: 'Workers R2 Storage Bucket Item Read',
  'read-write': 'Workers R2 Storage Bucket Item Write',
};

const JURISDICTIONS: readonly R2Jurisdiction[] = ['default', 'eu', 'us', 'fedramp'];
const BUCKET_NAME = /^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/u;
const TOKEN_ID = /^[a-f0-9]{32}$/iu;
/**
 * How long a recorded rotation intent may be in flight before another
 * operation may reconcile it. Inside the lease the token may be about to be
 * registered, so revoking it would kill a live key.
 */
const ROTATION_LEASE_MS = 5 * 60_000;

/** The S3 endpoint of a bucket in one jurisdiction. */
export function r2Endpoint(accountId: string, jurisdiction: R2Jurisdiction): string {
  return `https://${accountId}${jurisdiction === 'default' ? '' : `.${jurisdiction}`}.r2.cloudflarestorage.com`;
}

/** The Cloudflare policy resource that scopes a token to one bucket. */
export function r2PolicyResource(
  accountId: string,
  jurisdiction: R2Jurisdiction,
  bucket: string,
): string {
  return `com.cloudflare.edge.r2.bucket.${accountId}_${jurisdiction}_${bucket}`;
}

/** The audit surface a grant writes to; the platform AuditLog in production. */
export type R2GrantAuditor = Pick<AuditLog, 'record'>;

export type R2GrantAuditAction =
  | 'r2.grant.issued'
  | 'r2.grant.rotated'
  | 'r2.grant.revoked'
  | 'r2.grant.revoke-pending'
  | 'r2.grant.rotation-reconciled'
  | 'r2.grant.lifecycle-conflict'
  | 'r2.grant.issue-unresolved'
  | 'r2.grant.issue-reconciled';

export type R2IssueHooks = {
  /** The token name; a Run passes a name it has already recorded. */
  readonly tokenName?: string;
  /** Called after provider preflight and before the token write. */
  readonly beforeCreate?: (intent: R2TokenIntent) => Promise<void>;
  /** The grant record's id; generated when omitted. */
  readonly keyId?: string;
  /**
   * Who owns a token whose grant record could not be written. `revoke` (the
   * default) deletes it here; `leave` keeps it so a Run's compensation can
   * find it by the intent it recorded.
   */
  readonly onRecordFailure?: 'revoke' | 'leave';
};

/** How a provider-side revoke ended. */
export type R2RevokeOutcome = 'confirmed' | 'pending-provider' | 'failed-provider';

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Cloudflare account tokens require a UTC timestamp with whole seconds. */
function wholeSeconds(value: string): string {
  return new Date(value).toISOString().replace(/\.\d{3}Z$/u, 'Z');
}

/**
 * A token write the provider refused outright: no token can exist, so the
 * recorded intent is cleared instead of kept for a reconcile.
 */
function isDefiniteTokenRefusal(error: unknown): boolean {
  return (
    error instanceof CloudflareApiError &&
    (error.kind === 'unauthorized' ||
      error.kind === 'forbidden' ||
      error.status === 400 ||
      error.status === 409 ||
      error.status === 422)
  );
}

/** The evidence window of an intent: the issue time recoverToken matches on. */
const INTENT_EVIDENCE_MS = 60_000;

/** Whether a recorded rotation is old enough that it cannot still be registering. */
function rotationIsStale(record: R2KeyRecord): boolean {
  const requested = Date.parse(record.rotateRequestedAt ?? '');
  return !Number.isFinite(requested) || requested <= Date.now() - ROTATION_LEASE_MS;
}

function stateOf(record: R2KeyRecord): R2GrantState {
  if (record.revokedAt) return 'revoked';
  if (record.revocation) return 'revoke-pending';
  if (record.supersededBy) return 'retiring';
  return 'active';
}

function summary(record: R2KeyRecord): R2AccessKeySummary {
  return {
    id: record.id,
    label: record.label,
    account: record.account,
    accountId: record.accountId,
    bucket: record.bucket,
    jurisdiction: record.jurisdiction,
    permission: record.permission,
    expiresAt: record.expiresAt,
    createdAt: record.createdAt,
    revokedAt: record.revokedAt,
    accessKeyId: record.accessKeyId,
    endpoint: record.endpoint,
    region: 'auto',
    issuer: record.issuer,
    scope: {
      accountId: record.accountId,
      bucket: record.bucket,
      jurisdiction: record.jurisdiction,
      permission: record.permission,
    },
    keyVersion: record.keyVersion,
    state: stateOf(record),
    ...(record.actorKind !== undefined &&
      record.actorId !== undefined && {
        issuedBy: { kind: record.actorKind, id: record.actorId },
      }),
    ...(record.handoffAt !== undefined && { handoffAt: record.handoffAt }),
    ...(record.rotatedFrom !== undefined && { rotatedFrom: record.rotatedFrom }),
    ...(record.supersededBy !== undefined && { supersededBy: record.supersededBy }),
    ...(record.revokeRequestedAt !== undefined && {
      revokeRequestedAt: record.revokeRequestedAt,
    }),
    ...(record.revokeConfirmedAt !== undefined && {
      revokeConfirmedAt: record.revokeConfirmedAt,
    }),
    ...(record.revocation !== undefined && { revocation: record.revocation }),
  };
}

export function assertR2Request(input: R2AccessKeyRequest): void {
  if (typeof input.bucket !== 'string' || !BUCKET_NAME.test(input.bucket))
    throw new BadRequestException('Enter a valid R2 bucket name');
  if (!JURISDICTIONS.includes(input.jurisdiction))
    throw new BadRequestException('Choose a valid R2 jurisdiction');
  if (input.permission !== 'read' && input.permission !== 'read-write')
    throw new BadRequestException('Choose an R2 key permission');
  if (typeof input.label !== 'string' || input.label.trim() === '' || input.label.length > 64)
    throw new BadRequestException('Enter a key label of at most 64 characters');
  const expires = Date.parse(input.expiresAt);
  if (!Number.isFinite(expires) || expires <= Date.now())
    throw new BadRequestException('Choose an expiry in the future');
}

/**
 * R2 grants: policy lookup, one-time handoff, rotation and revoke.
 *
 * Policy lookup proves the bucket is readable in the jurisdiction and finds the
 * permission group a grant would use. Issue creates a scoped Cloudflare token
 * and records the grant (never its secret); rotation issues a new token for the
 * same scope and keeps the old one valid until its revoke is confirmed; revoke
 * deletes the token, reads it back to confirm, and leaves a pending revoke that
 * can be retried.
 */
@Injectable()
export class R2Access {
  constructor(
    private readonly access: CloudflareProductAccess,
    private readonly http: CloudflareProductsHttp,
    @Inject(R2_KEY_STORE) private readonly keys: R2KeyStore,
    @Inject(AuditLog) private readonly audit: R2GrantAuditor,
  ) {}

  async policy(
    workspaceId: string,
    actor: AuditActor,
    request: { account?: string; bucket: string; jurisdiction: R2Jurisdiction },
  ): Promise<R2BucketPolicy> {
    const access = await this.access.resolve(workspaceId, actor, request.account);
    return await this.policyFor(access, request.bucket, request.jurisdiction);
  }

  async list(workspaceId: string): Promise<R2AccessKeySummary[]> {
    return (await this.keys.list(workspaceId)).map(summary);
  }

  async issue(
    workspaceId: string,
    actor: AuditActor,
    request: R2AccessKeyRequest,
  ): Promise<R2AccessKeyIssued> {
    const access = await this.access.resolve(workspaceId, actor, request.account);
    return await this.issueFor(workspaceId, actor, access, request);
  }

  /**
   * Revokes one grant's provider token.
   *
   * The token is deleted and then read back: only a 404 proves it is gone. An
   * unconfirmed revoke is recorded on the grant and can be retried.
   */
  async revoke(workspaceId: string, actor: AuditActor, keyId: string): Promise<R2AccessKeySummary> {
    let record = await this.keys.get(workspaceId, keyId);
    if (!record) throw new NotFoundException('Access key not found');
    if (record.revokedAt) return summary(record);
    const access = await this.access.resolve(workspaceId, actor, record.account);
    if (access.accountId !== record.accountId)
      throw new BadRequestException('Reconnect the original Cloudflare account to revoke this key');
    if (record.pendingToken) {
      // A fresh intent may belong to a rotation that is still registering its
      // token; only an abandoned one is reconciled here.
      if (!rotationIsStale(record)) {
        // The rotation holds a live claim: this revoke lost before touching
        // the provider, and the loss is audited like any other.
        await this.auditConflict('revoke', workspaceId, actor, record);
        throw new ConflictException(
          'A rotation is in progress for this key; retry when it finishes',
        );
      }
      record = await this.reconcileRotation(workspaceId, access, record);
    }
    if (record.revokeRequestedAt === undefined) {
      const requested = await this.keys.updateLifecycle(workspaceId, keyId, record.version, {
        revokeRequestedAt: new Date().toISOString(),
      });
      if (!requested) {
        await this.auditConflict('revoke', workspaceId, actor, record);
        throw new ConflictException('The grant changed while revoking it; reload and retry');
      }
      record = requested;
    }
    const outcome = await this.deleteToken(access, record.accessKeyId);
    const now = new Date().toISOString();
    const patch =
      outcome === 'confirmed'
        ? { revokedAt: now, revokeConfirmedAt: now, revocation: undefined }
        : { revocation: outcome };
    let updated = await this.keys.updateLifecycle(workspaceId, keyId, record.version, patch);
    if (!updated) {
      // Another transition won while the provider delete ran. The provider
      // answer is still true, so apply it to the current record once.
      const current = await this.keys.get(workspaceId, keyId);
      updated = current?.revokedAt
        ? current
        : current
          ? await this.keys.updateLifecycle(workspaceId, keyId, current.version, patch)
          : undefined;
      if (!updated) {
        await this.auditConflict('revoke-confirmation', workspaceId, actor, record);
        throw new ConflictException('The grant changed while recording the revoke; retry');
      }
    }
    if (outcome !== 'confirmed') {
      await this.auditGrant('r2.grant.revoke-pending', workspaceId, actor, updated, {
        attempt: record.revokeRequestedAt,
        reason: outcome,
      });
      throw new BadGatewayException(
        'Cloudflare did not confirm the revoke. The key stays listed for a retry.',
      );
    }
    await this.auditGrant('r2.grant.revoked', workspaceId, actor, updated, {
      attempt: record.revokeRequestedAt,
    });
    return summary(updated);
  }

  /**
   * Rotates one grant: issues a new token with the same scope and records it as
   * the next key version.
   *
   * The old token is never revoked here. It stays valid until the consumer
   * moves and an explicit revoke is confirmed, which is what makes the
   * handoff safe.
   */
  async rotate(
    workspaceId: string,
    actor: AuditActor,
    keyId: string,
    request: R2KeyRotationRequest = {},
  ): Promise<R2AccessKeyIssued> {
    let record = await this.keys.get(workspaceId, keyId);
    if (!record) throw new NotFoundException('Access key not found');
    if (record.revokedAt) throw new ConflictException('This key is already revoked');
    if (record.revocation) {
      await this.auditConflict('rotate', workspaceId, actor, record);
      throw new ConflictException('This key has an unconfirmed revoke; retry the revoke first');
    }
    if (record.revokeRequestedAt) {
      await this.auditConflict('rotate', workspaceId, actor, record);
      throw new ConflictException('This key has a revoke in progress; retry when it finishes');
    }
    if (record.supersededBy) throw new ConflictException('This key was already rotated');
    const access = await this.access.resolve(workspaceId, actor, record.account);
    if (access.accountId !== record.accountId)
      throw new BadRequestException('Reconnect the original Cloudflare account to rotate this key');
    if (record.pendingToken) record = await this.reconcileRotation(workspaceId, access, record);

    const expiresAt =
      request.expiresAt === undefined
        ? record.expiresAt
        : new Date(request.expiresAt).toISOString();
    if (!Number.isFinite(Date.parse(expiresAt)) || Date.parse(expiresAt) <= Date.now())
      throw new BadRequestException('Choose an expiry in the future');

    const policy = await this.policyFor(access, record.bucket, record.jurisdiction);
    if (!policy.bucketReadable)
      throw new BadGatewayException(
        'Cloudflare could not read this bucket in the selected jurisdiction',
      );
    const group = policy.permissionGroups.find((entry) => entry.permission === record.permission);
    if (!group?.groupId)
      throw new BadGatewayException(
        'Cloudflare does not offer this R2 permission group for the account',
      );

    const intent: R2TokenIntent = {
      accountId: access.accountId,
      name: `Ostia ${record.label} v${record.keyVersion + 1} ${randomUUID().slice(0, 8)}`,
      resource: policy.policyResource,
      groupId: group.groupId,
      expiresAt: wholeSeconds(expiresAt),
      startedAt: Date.now(),
    };
    // The intent write is the rotation's claim: it must still be the record we
    // read, or a concurrent revoke already changed the grant.
    const pending = await this.keys.updateLifecycle(workspaceId, keyId, record.version, {
      rotateRequestedAt: new Date().toISOString(),
      pendingToken: intent,
    });
    if (!pending) {
      await this.auditConflict('rotate', workspaceId, actor, record);
      throw new ConflictException('The grant changed while rotation was starting; retry');
    }

    let result: { id: string; value: string };
    try {
      result = await this.createToken(
        access,
        intent.name,
        intent.expiresAt,
        intent.resource,
        intent.groupId,
      );
    } catch (error) {
      // The intent is recorded, so a token the ambiguous write created is found
      // and revoked by the next rotate or revoke instead of being orphaned.
      throw new BadGatewayException(`Cloudflare could not issue the R2 key. ${message(error)}`);
    }
    const now = new Date().toISOString();
    let next: R2KeyRecord;
    try {
      next = await this.keys.insert({
        id: randomUUID(),
        workspaceId,
        account: access.account,
        accountId: access.accountId,
        bucket: record.bucket,
        jurisdiction: record.jurisdiction,
        permission: record.permission,
        label: record.label,
        expiresAt,
        accessKeyId: result.id,
        endpoint: record.endpoint,
        createdAt: now,
        revokedAt: null,
        issuer: 'cloudflare',
        keyVersion: record.keyVersion + 1,
        version: 1,
        actorKind: actor.kind,
        actorId: actor.id,
        handoffAt: now,
        rotatedFrom: record.id,
      });
    } catch (error) {
      await this.closePendingRotation(workspaceId, access, pending, result.id);
      throw error;
    }
    let finalized: R2KeyRecord;
    try {
      const updated = await this.keys.updateLifecycle(workspaceId, keyId, pending.version, {
        supersededBy: next.id,
        rotateRequestedAt: undefined,
        pendingToken: undefined,
      });
      if (!updated) throw new ConflictException('The grant changed while rotation was finishing');
      finalized = updated;
    } catch (error) {
      const outcome = await this.deleteToken(access, next.accessKeyId);
      const at = new Date().toISOString();
      await this.keys.updateLifecycle(
        workspaceId,
        next.id,
        next.version,
        outcome === 'confirmed'
          ? { revokedAt: at, revokeConfirmedAt: at }
          : { revocation: outcome },
      );
      if (outcome === 'confirmed') await this.clearPendingRotation(workspaceId, keyId, intent);
      throw error;
    }
    try {
      await this.auditGrant('r2.grant.rotated', workspaceId, actor, next, {
        rotatedFrom: record.id,
        previousKeyVersion: record.keyVersion,
        policyResource: policy.policyResource,
      });
    } catch (error) {
      // A rotated grant is never active without its audit record: revoke the
      // new token and give the old grant its active state back.
      const outcome = await this.deleteToken(access, next.accessKeyId);
      const at = new Date().toISOString();
      await this.keys.updateLifecycle(
        workspaceId,
        next.id,
        next.version,
        outcome === 'confirmed'
          ? { revokedAt: at, revokeConfirmedAt: at }
          : { revocation: outcome },
      );
      if (outcome === 'confirmed')
        await this.keys.updateLifecycle(workspaceId, keyId, finalized.version, {
          supersededBy: undefined,
          rotateRequestedAt: undefined,
          pendingToken: undefined,
        });
      throw error;
    }
    return {
      key: summary(next),
      credentials: this.credentials(access, next, result.value),
    };
  }

  /** The policy evidence for one bucket, without re-reading the connection. */
  async policyFor(
    access: CloudflareAccountAccess,
    bucket: string,
    jurisdiction: R2Jurisdiction,
  ): Promise<R2BucketPolicy> {
    if (typeof bucket !== 'string' || !BUCKET_NAME.test(bucket))
      throw new BadRequestException('Enter a valid R2 bucket name');
    if (!JURISDICTIONS.includes(jurisdiction))
      throw new BadRequestException('Choose a valid R2 jurisdiction');
    const init =
      jurisdiction === 'default' ? {} : { headers: { 'cf-r2-jurisdiction': jurisdiction } };
    let bucketReadable = true;
    try {
      await this.http.request(
        access,
        `/accounts/${access.accountId}/r2/buckets/${encodeURIComponent(bucket)}`,
        'Cloudflare R2 bucket lookup',
        init,
      );
    } catch {
      bucketReadable = false;
    }
    const permissionGroups = await Promise.all(
      (Object.entries(PERMISSION_GROUPS) as [R2KeyPermission, string][]).map(
        async ([permission, name]) => {
          try {
            const answer = await this.http.request<{ id: string; name: string }[]>(
              access,
              `/accounts/${access.accountId}/tokens/permission_groups?name=${encodeURIComponent(name)}`,
              'Cloudflare token permission groups',
            );
            const group = answer.result.find(
              (entry) => entry.name === name && TOKEN_ID.test(entry.id),
            );
            return group
              ? { permission, name, groupId: group.id, state: 'available' as const }
              : { permission, name, state: 'unavailable' as const };
          } catch {
            return { permission, name, state: 'unavailable' as const };
          }
        },
      ),
    );
    return {
      account: access.account,
      accountId: access.accountId,
      bucket,
      jurisdiction,
      endpoint: r2Endpoint(access.accountId, jurisdiction),
      bucketReadable,
      policyResource: r2PolicyResource(access.accountId, jurisdiction, bucket),
      permissionGroups,
    };
  }

  /**
   * Issues one grant with an already-resolved account.
   *
   * A Run uses this directly so its write-ahead record and this token share one
   * account resolution; the public `issue` is the same call with a fresh one.
   */
  async issueFor(
    workspaceId: string,
    actor: AuditActor,
    access: CloudflareAccountAccess,
    request: R2AccessKeyRequest,
    hooks: R2IssueHooks = {},
  ): Promise<R2AccessKeyIssued> {
    assertR2Request(request);
    const policy = await this.policyFor(access, request.bucket, request.jurisdiction);
    if (!policy.bucketReadable)
      throw new BadGatewayException(
        'Cloudflare could not read this bucket in the selected jurisdiction',
      );
    const group = policy.permissionGroups.find((entry) => entry.permission === request.permission);
    if (!group?.groupId)
      throw new BadGatewayException(
        'Cloudflare does not offer this R2 permission group for the account',
      );
    const keyId = hooks.keyId ?? randomUUID();
    const tokenName = hooks.tokenName ?? `Ostia ${request.label} ${randomUUID().slice(0, 8)}`;
    const expiresAt = wholeSeconds(request.expiresAt);
    const intent: R2TokenIntent = {
      accountId: access.accountId,
      name: tokenName,
      resource: policy.policyResource,
      groupId: group.groupId,
      expiresAt,
      startedAt: Date.now(),
    };
    await hooks.beforeCreate?.(intent);
    // A Run carries the intent in its Run record; the direct path records one
    // here before the provider write, so an ambiguous timeout is never a guess.
    const recorded =
      hooks.beforeCreate === undefined
        ? await this.keys.saveIntent({
            id: keyId,
            workspaceId,
            account: access.account,
            accountId: access.accountId,
            request,
            intent,
            actorKind: actor.kind,
            actorId: actor.id,
            status: 'pending',
          })
        : undefined;
    let result: { id: string; value: string };
    try {
      result = await this.createToken(
        access,
        tokenName,
        expiresAt,
        policy.policyResource,
        group.groupId,
      );
    } catch (error) {
      if (recorded) await this.settleFailedIssue(workspaceId, actor, recorded, error);
      throw new BadGatewayException(`Cloudflare could not issue the R2 key. ${message(error)}`);
    }
    const now = new Date().toISOString();
    let record: R2KeyRecord;
    try {
      record = await this.keys.insert({
        id: keyId,
        workspaceId,
        account: access.account,
        accountId: access.accountId,
        bucket: request.bucket,
        jurisdiction: request.jurisdiction,
        permission: request.permission,
        label: request.label,
        expiresAt: new Date(request.expiresAt).toISOString(),
        accessKeyId: result.id,
        endpoint: r2Endpoint(access.accountId, request.jurisdiction),
        createdAt: now,
        revokedAt: null,
        issuer: 'cloudflare',
        keyVersion: 1,
        version: 1,
        actorKind: actor.kind,
        actorId: actor.id,
        handoffAt: now,
      });
    } catch (error) {
      if (hooks.onRecordFailure !== 'leave') {
        // The token exists before the record does: revoke it rather than leak it.
        const outcome = await this.deleteToken(access, result.id);
        if (recorded) {
          if (outcome === 'confirmed') await this.keys.clearIntent(workspaceId, recorded.id);
          else
            await this.keepIntentUnresolved(
              workspaceId,
              actor,
              recorded,
              'The token revoke was not confirmed',
            );
        }
      }
      throw error;
    }
    // The grant owns the token now: a leftover intent is reconciled by
    // ownership, never by revoking a registered key.
    if (recorded) await this.keys.clearIntent(workspaceId, recorded.id).catch(() => undefined);
    try {
      await this.auditGrant('r2.grant.issued', workspaceId, actor, record, {
        policyResource: policy.policyResource,
      });
    } catch (error) {
      // A grant is never active without its audit record.
      const outcome = await this.deleteToken(access, result.id);
      const at = new Date().toISOString();
      const patch =
        outcome === 'confirmed'
          ? { revokedAt: at, revokeConfirmedAt: at }
          : { revocation: outcome };
      const current = await this.keys.get(workspaceId, record.id);
      if (current) await this.keys.updateLifecycle(workspaceId, record.id, current.version, patch);
      throw error;
    }
    return {
      key: summary(record),
      credentials: this.credentials(access, record, result.value),
    };
  }

  /**
   * Finds the token a recorded intent may have created.
   *
   * Only an exact match (name, expiry, policy resource, permission group and
   * issue time) counts, and only when exactly one token matches: an ambiguous
   * search answers undefined so compensation refuses to revoke the wrong key.
   */
  async recoverToken(
    access: CloudflareAccountAccess,
    intent: R2TokenIntent,
  ): Promise<{ accountId: string; tokenId: string } | undefined> {
    if (access.accountId !== intent.accountId) return undefined;
    type ListedToken = {
      id: string;
      name: string;
      issued_on?: string;
      expires_on?: string;
      policies?: {
        effect: string;
        resources?: Record<string, unknown>;
        permission_groups?: { id: string }[];
      }[];
    };
    const found = new Set<string>();
    for (let page = 1; page <= 20; page += 1) {
      const answer = await this.http.request<ListedToken[]>(
        access,
        `/accounts/${access.accountId}/tokens?page=${page}&per_page=50`,
        'Cloudflare account token list',
      );
      for (const token of answer.result) {
        const issued = Date.parse(token.issued_on ?? '');
        const tokenPolicy = token.policies?.[0];
        if (
          token.name !== intent.name ||
          !TOKEN_ID.test(token.id) ||
          !(issued >= intent.startedAt - 5_000 && issued <= intent.startedAt + 60_000) ||
          Date.parse(token.expires_on ?? '') !== Date.parse(intent.expiresAt) ||
          token.policies?.length !== 1 ||
          tokenPolicy?.effect !== 'allow' ||
          Object.keys(tokenPolicy.resources ?? {}).length !== 1 ||
          tokenPolicy.resources?.[intent.resource] !== '*' ||
          tokenPolicy.permission_groups?.length !== 1 ||
          tokenPolicy.permission_groups[0]?.id !== intent.groupId
        )
          continue;
        found.add(token.id);
      }
      const totalPages = answer.resultInfo?.total_pages;
      if (answer.result.length === 0 || (totalPages !== undefined && page >= totalPages)) break;
    }
    return found.size === 1 ? { accountId: access.accountId, tokenId: [...found][0]! } : undefined;
  }

  /**
   * Reconciles direct token writes whose outcome is unknown.
   *
   * An intent is matched upstream by its exact policy identity: a token found
   * and not owned by a grant is revoked; one already registered is only
   * cleared; no match inside the evidence window closes as not created. A
   * provider or listing failure keeps the intent unresolved.
   */
  async reconcileIssues(
    workspaceId: string,
    actor: AuditActor,
  ): Promise<{ resolved: number; unresolved: number }> {
    const records = await this.keys.listIntents(workspaceId);
    let resolved = 0;
    for (const record of records) {
      // A pending intent inside the lease may still be in flight.
      if (
        record.status === 'pending' &&
        Date.now() <= Date.parse(record.createdAt) + ROTATION_LEASE_MS
      )
        continue;
      try {
        const access = await this.access.resolve(workspaceId, actor, record.account);
        if (access.accountId !== record.accountId) continue;
        if (await this.reconcileIssue(workspaceId, actor, access, record)) resolved += 1;
      } catch {
        // A connection or provider failure is not evidence; keep the intent.
      }
    }
    return { resolved, unresolved: records.length - resolved };
  }

  /**
   * Deletes one token and confirms it natively: only a 404 on read proves the
   * token is gone. A successful delete whose read still lists it, or whose read
   * is ambiguous, stays pending for a retry.
   */
  async deleteToken(access: CloudflareAccountAccess, tokenId: string): Promise<R2RevokeOutcome> {
    try {
      await this.http.request(
        access,
        `/accounts/${access.accountId}/tokens/${encodeURIComponent(tokenId)}`,
        'Cloudflare token revoke',
        { method: 'DELETE' },
      );
    } catch (error) {
      if (error instanceof CloudflareApiError && error.status === 404) return 'confirmed';
      return isCloudflarePermissionRejection(error) ? 'failed-provider' : 'pending-provider';
    }
    try {
      await this.http.request(
        access,
        `/accounts/${access.accountId}/tokens/${encodeURIComponent(tokenId)}`,
        'Cloudflare token confirmation',
      );
      return 'pending-provider';
    } catch (error) {
      if (error instanceof CloudflareApiError && error.status === 404) return 'confirmed';
      return 'pending-provider';
    }
  }

  /**
   * Revokes the token behind a provision Run's rollback and closes the grant
   * record that owns it, so a crash between checkpoints leaves no active key.
   */
  async revokeForCompensation(
    workspaceId: string,
    actor: AuditActor,
    access: CloudflareAccountAccess,
    tokenId: string,
    reason: string,
  ): Promise<R2RevokeOutcome> {
    const outcome = await this.deleteToken(access, tokenId);
    let record = await this.keys.findByAccessKeyId(workspaceId, tokenId);
    if (!record || record.revokedAt) return outcome;
    const now = new Date().toISOString();
    if (outcome !== 'confirmed') {
      await this.keys.updateLifecycle(workspaceId, record.id, record.version, {
        revocation: outcome,
      });
      return outcome;
    }
    const patch = {
      revokedAt: now,
      revokeConfirmedAt: now,
      revocation: undefined,
      rotateRequestedAt: undefined,
      pendingToken: undefined,
    };
    let updated = await this.keys.updateLifecycle(workspaceId, record.id, record.version, patch);
    if (!updated) {
      // A concurrent transition won; re-read once and close it on the fresh version.
      record = (await this.keys.get(workspaceId, record.id)) ?? record;
      if (!record.revokedAt)
        updated = await this.keys.updateLifecycle(workspaceId, record.id, record.version, patch);
      else updated = record;
    }
    if (updated && !updated.revokedAt)
      await this.auditGrant('r2.grant.revoked', workspaceId, actor, updated, { reason });
    return outcome;
  }

  /** The one-time answer: the secret is derived from the token value, never stored. */
  private credentials(
    access: CloudflareAccountAccess,
    record: R2KeyRecord,
    tokenValue: string,
  ): R2AccessKeyIssued['credentials'] {
    return {
      type: 'r2',
      accountId: access.accountId,
      bucket: record.bucket,
      endpoint: record.endpoint,
      accessKeyId: record.accessKeyId,
      // Cloudflare's R2 S3 secret for an API token is the SHA-256 of its value.
      secretAccessKey: createHash('sha256').update(tokenValue).digest('hex'),
      region: 'auto',
    };
  }

  /**
   * One token write. The classified provider error is left intact so a caller
   * can tell a definite refusal from an ambiguous one before wrapping it.
   */
  private async createToken(
    access: CloudflareAccountAccess,
    name: string,
    expiresAt: string,
    resource: string,
    groupId: string,
  ): Promise<{ id: string; value: string }> {
    const answer = await this.http.request<{ id: string; value: string }>(
      access,
      `/accounts/${access.accountId}/tokens`,
      'Cloudflare token creation',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name,
          expires_on: expiresAt,
          policies: [
            {
              effect: 'allow',
              resources: { [resource]: '*' },
              permission_groups: [{ id: groupId }],
            },
          ],
        }),
      },
    );
    if (!TOKEN_ID.test(answer.result.id) || !answer.result.value)
      throw new Error('Cloudflare returned an invalid token');
    return answer.result;
  }

  /**
   * Keeps a failed direct issue as evidence.
   *
   * A definite refusal means no token exists, so the intent is cleared. Any
   * other answer may have created one: the intent is marked unresolved and a
   * reconcile finds the token by it.
   */
  private async settleFailedIssue(
    workspaceId: string,
    actor: AuditActor,
    record: R2TokenIntentRecord,
    error: unknown,
  ): Promise<void> {
    if (isDefiniteTokenRefusal(error)) {
      await this.keys.clearIntent(workspaceId, record.id);
      return;
    }
    await this.keepIntentUnresolved(workspaceId, actor, record, message(error));
  }

  private async keepIntentUnresolved(
    workspaceId: string,
    actor: AuditActor,
    record: R2TokenIntentRecord,
    error: string,
  ): Promise<void> {
    const updated = await this.keys.updateIntent(workspaceId, record.id, record.version, {
      status: 'unresolved',
      error,
    });
    if (updated)
      await this.auditIssueIntent('r2.grant.issue-unresolved', workspaceId, actor, updated, {
        outcome: 'unresolved',
        error,
      }).catch(() => undefined);
  }

  /** One intent against provider evidence; true when it is settled. */
  private async reconcileIssue(
    workspaceId: string,
    actor: AuditActor,
    access: CloudflareAccountAccess,
    record: R2TokenIntentRecord,
  ): Promise<boolean> {
    const recovered = await this.recoverToken(access, record.intent);
    if (recovered) {
      const owner = await this.keys.findByAccessKeyId(workspaceId, recovered.tokenId);
      if (owner) {
        // The token already became a grant: never revoke a registered key.
        await this.keys.clearIntent(workspaceId, record.id);
        await this.auditIssueIntent('r2.grant.issue-reconciled', workspaceId, actor, record, {
          outcome: 'registered',
          grantId: owner.id,
          tokenId: recovered.tokenId,
        });
        return true;
      }
      const outcome = await this.deleteToken(access, recovered.tokenId);
      if (outcome !== 'confirmed') {
        await this.keepIntentUnresolved(
          workspaceId,
          actor,
          record,
          `The token revoke was not confirmed (${outcome})`,
        );
        return false;
      }
      await this.keys.clearIntent(workspaceId, record.id);
      await this.auditIssueIntent('r2.grant.issue-reconciled', workspaceId, actor, record, {
        outcome: 'revoked',
        tokenId: recovered.tokenId,
      });
      return true;
    }
    // No exact match. The evidence window is all recoverToken can ever match,
    // so once it closes, absence is the answer rather than an unfinished token.
    if (Date.now() > record.intent.startedAt + INTENT_EVIDENCE_MS) {
      await this.keys.clearIntent(workspaceId, record.id);
      await this.auditIssueIntent('r2.grant.issue-reconciled', workspaceId, actor, record, {
        outcome: 'not-created',
      });
      return true;
    }
    return false;
  }

  /** Audit of one direct-issue intent: issuer, scope, actor, version, outcome. */
  private async auditIssueIntent(
    action: 'r2.grant.issue-unresolved' | 'r2.grant.issue-reconciled',
    workspaceId: string,
    actor: AuditActor,
    record: R2TokenIntentRecord,
    extra: Record<string, unknown> = {},
  ): Promise<void> {
    await this.audit.record({
      workspaceId,
      eventKey: `r2-token-intent:${workspaceId}:${record.id}:${action}`,
      actor,
      action,
      subject: record.id,
      metadata: {
        issuer: 'cloudflare',
        scope: {
          accountId: record.accountId,
          bucket: record.request.bucket,
          jurisdiction: record.request.jurisdiction,
          permission: record.request.permission,
        },
        actor: { kind: actor.kind, id: actor.id },
        keyVersion: 1,
        keyId: record.id,
        tokenName: record.intent.name,
        ...extra,
      },
    });
  }

  /**
   * A recorded rotation intent from an interrupted attempt: revoke the token it
   * names (an exact intent match) and clear the intent. A token list that cannot
   * be read keeps the intent so the next attempt reconciles it.
   */
  private async reconcileRotation(
    workspaceId: string,
    access: CloudflareAccountAccess,
    record: R2KeyRecord,
  ): Promise<R2KeyRecord> {
    let recovered: { accountId: string; tokenId: string } | undefined;
    try {
      recovered = await this.recoverToken(access, record.pendingToken!);
    } catch {
      throw new ConflictException(
        'The previous rotation token could not be listed; retry when Cloudflare is reachable',
      );
    }
    if (recovered) {
      const owner = await this.keys.findByAccessKeyId(workspaceId, recovered.tokenId);
      if (owner) {
        // The token already became a grant (a crash after its insert): never
        // revoke a live key, only drop the stale intent.
        const cleared = await this.keys.updateLifecycle(workspaceId, record.id, record.version, {
          rotateRequestedAt: undefined,
          pendingToken: undefined,
        });
        if (!cleared)
          throw new ConflictException('The grant changed while reconciling the rotation');
        await this.auditGrant(
          'r2.grant.rotation-reconciled',
          workspaceId,
          { kind: 'system', id: 'r2-grant-rotation' },
          cleared,
          { recovered: true, outcome: 'registered', tokenId: recovered.tokenId },
        );
        return cleared;
      }
      const outcome = await this.deleteToken(access, recovered.tokenId);
      if (outcome !== 'confirmed')
        throw new ConflictException('The previous rotation token could not be revoked; retry');
    }
    const updated = await this.keys.updateLifecycle(workspaceId, record.id, record.version, {
      rotateRequestedAt: undefined,
      pendingToken: undefined,
    });
    if (!updated) throw new ConflictException('The grant changed while reconciling the rotation');
    await this.auditGrant(
      'r2.grant.rotation-reconciled',
      workspaceId,
      { kind: 'system', id: 'r2-grant-rotation' },
      updated,
      { recovered: recovered !== undefined },
    );
    return updated;
  }

  /**
   * Revokes a just-created token after a failed rotation record write.
   *
   * A confirmed revoke clears the intent; an unconfirmed one keeps it so the
   * next rotation retries the revoke instead of losing track of the token.
   */
  private async closePendingRotation(
    workspaceId: string,
    access: CloudflareAccountAccess,
    record: R2KeyRecord,
    tokenId: string,
  ): Promise<void> {
    const outcome = await this.deleteToken(access, tokenId);
    if (outcome === 'confirmed' && record.pendingToken)
      await this.clearPendingRotation(workspaceId, record.id, record.pendingToken);
  }

  /** Clears one rotation intent only while the record still carries it. */
  private async clearPendingRotation(
    workspaceId: string,
    keyId: string,
    intent: R2TokenIntent,
  ): Promise<void> {
    const current = await this.keys.get(workspaceId, keyId);
    if (!current || current.revokedAt || current.pendingToken?.name !== intent.name) return;
    await this.keys.updateLifecycle(workspaceId, keyId, current.version, {
      rotateRequestedAt: undefined,
      pendingToken: undefined,
    });
  }

  /** Records a lost lifecycle race: the loser applied no provider change. */
  private async auditConflict(
    operation: 'rotate' | 'revoke' | 'revoke-confirmation',
    workspaceId: string,
    actor: AuditActor,
    record: R2KeyRecord,
  ): Promise<void> {
    await this.auditGrant('r2.grant.lifecycle-conflict', workspaceId, actor, record, {
      operation,
      outcome: 'lost',
      attemptedVersion: record.version,
    }).catch(() => undefined);
  }

  private async auditGrant(
    action: R2GrantAuditAction,
    workspaceId: string,
    actor: AuditActor,
    record: R2KeyRecord,
    extra: Record<string, unknown> = {},
  ): Promise<void> {
    const attempt = typeof extra.attempt === 'string' ? `:${extra.attempt}` : '';
    const event: AuditEventInput = {
      workspaceId,
      eventKey: `r2-grant:${workspaceId}:${record.id}:${action}:${record.keyVersion}${attempt}`,
      actor,
      action,
      subject: record.id,
      metadata: {
        issuer: record.issuer,
        scope: {
          accountId: record.accountId,
          bucket: record.bucket,
          jurisdiction: record.jurisdiction,
          permission: record.permission,
        },
        actor: { kind: actor.kind, id: actor.id },
        keyVersion: record.keyVersion,
        keyId: record.id,
        ...(record.rotatedFrom !== undefined && { rotatedFrom: record.rotatedFrom }),
        ...(record.supersededBy !== undefined && { supersededBy: record.supersededBy }),
        ...extra,
      },
    };
    await this.audit.record(event);
  }
}
