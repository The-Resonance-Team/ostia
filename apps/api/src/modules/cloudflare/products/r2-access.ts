import {
  BadGatewayException,
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  R2AccessKeyIssued,
  R2AccessKeyRequest,
  R2AccessKeySummary,
  R2BucketPolicy,
  R2Jurisdiction,
  R2KeyPermission,
} from '@ostia/contracts';
import { createHash, randomUUID } from 'node:crypto';
import type { AuditActor } from '../../../platform/identity/principal';
import { CloudflareApiError, isCloudflarePermissionRejection } from '../connection/http';
import { CloudflareProductAccess, type CloudflareAccountAccess } from './product-access';
import { CloudflareProductsHttp } from './product-http';
import { R2_KEY_STORE, type R2KeyRecord, type R2KeyStore } from './r2-key-store';

/** The permission group Cloudflare grants for each R2 key permission. */
const PERMISSION_GROUPS: Readonly<Record<R2KeyPermission, string>> = {
  read: 'Workers R2 Storage Bucket Item Read',
  'read-write': 'Workers R2 Storage Bucket Item Write',
};

const JURISDICTIONS: readonly R2Jurisdiction[] = ['default', 'eu', 'us', 'fedramp'];
const BUCKET_NAME = /^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/u;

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

/**
 * What the API wrote down before creating a token, so an interrupted Run can
 * find the token it may have created and revoke exactly that one.
 */
export type R2TokenIntent = {
  readonly accountId: string;
  readonly name: string;
  readonly resource: string;
  readonly groupId: string;
  readonly expiresAt: string;
  readonly startedAt: number;
};

export type R2IssueHooks = {
  /** The token name; a Run passes a name it has already recorded. */
  readonly tokenName?: string;
  /** Called after provider preflight and before the token write. */
  readonly beforeCreate?: (intent: R2TokenIntent) => Promise<void>;
  /** The key record's id; generated when omitted. */
  readonly keyId?: string;
};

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
    ...(record.revocation && { revocation: record.revocation }),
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
 * R2 access keys: policy lookup, jurisdiction and issue/revoke.
 *
 * Policy lookup proves the bucket is readable in the jurisdiction and finds the
 * permission group a key would grant. Issue creates a scoped Cloudflare token
 * and records its id (never its secret); revoke deletes that token and records
 * whether the provider confirmed it.
 */
@Injectable()
export class R2Access {
  constructor(
    private readonly access: CloudflareProductAccess,
    private readonly http: CloudflareProductsHttp,
    @Inject(R2_KEY_STORE) private readonly keys: R2KeyStore,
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
    return await this.issueFor(workspaceId, access, request);
  }

  async revoke(workspaceId: string, actor: AuditActor, keyId: string): Promise<R2AccessKeySummary> {
    const record = await this.keys.get(workspaceId, keyId);
    if (!record) throw new NotFoundException('Access key not found');
    if (record.revokedAt) return summary(record);
    const access = await this.access.resolve(workspaceId, actor, record.account);
    if (access.accountId !== record.accountId)
      throw new BadRequestException('Reconnect the original Cloudflare account to revoke this key');
    const outcome = await this.deleteToken(access, record.accessKeyId);
    const updated = await this.keys.updateRevocation(workspaceId, keyId, {
      ...(outcome === 'confirmed' && { revokedAt: new Date().toISOString() }),
      ...(outcome !== 'confirmed' && { revocation: outcome }),
    });
    if (outcome !== 'confirmed')
      throw new BadGatewayException(
        'Cloudflare did not confirm the revoke. The key stays listed for a retry.',
      );
    return summary(updated!);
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
              (entry) => entry.name === name && /^[a-f0-9]{32}$/iu.test(entry.id),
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
   * Issues one key with an already-resolved account.
   *
   * A Run uses this directly so its write-ahead record and this token share one
   * account resolution; the public `issue` is the same call with a fresh one.
   */
  async issueFor(
    workspaceId: string,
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
    const tokenName = hooks.tokenName ?? `Ostia ${request.label} ${randomUUID().slice(0, 8)}`;
    // Cloudflare account tokens require a UTC timestamp with whole seconds.
    const expiresAt = new Date(request.expiresAt).toISOString().replace(/\.\d{3}Z$/u, 'Z');
    await hooks.beforeCreate?.({
      accountId: access.accountId,
      name: tokenName,
      resource: policy.policyResource,
      groupId: group.groupId,
      expiresAt,
      startedAt: Date.now(),
    });
    let result: { id: string; value: string };
    try {
      const answer = await this.http.request<{ id: string; value: string }>(
        access,
        `/accounts/${access.accountId}/tokens`,
        'Cloudflare token creation',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            name: tokenName,
            expires_on: expiresAt,
            policies: [
              {
                effect: 'allow',
                resources: { [policy.policyResource]: '*' },
                permission_groups: [{ id: group.groupId }],
              },
            ],
          }),
        },
      );
      result = answer.result;
    } catch (error) {
      throw new BadGatewayException(
        `Cloudflare could not issue the R2 key. ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (!/^[a-f0-9]{32}$/iu.test(result.id) || !result.value)
      throw new BadGatewayException('Cloudflare returned an invalid token');
    let record: R2KeyRecord;
    try {
      record = await this.keys.insert({
        id: hooks.keyId ?? randomUUID(),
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
        createdAt: new Date().toISOString(),
        revokedAt: null,
      });
    } catch (error) {
      // The token exists before the record does: revoke it rather than leak it.
      await this.deleteToken(access, result.id);
      throw error;
    }
    return {
      key: summary(record),
      credentials: {
        type: 'r2',
        accountId: access.accountId,
        bucket: request.bucket,
        endpoint: r2Endpoint(access.accountId, request.jurisdiction),
        accessKeyId: result.id,
        secretAccessKey: createHash('sha256').update(result.value).digest('hex'),
        region: 'auto',
      },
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
          !/^[a-f0-9]{32}$/iu.test(token.id) ||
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

  /** Deletes one token; a 404 is already-gone and counts as confirmed. */
  async deleteToken(
    access: CloudflareAccountAccess,
    tokenId: string,
  ): Promise<'confirmed' | 'pending-provider' | 'failed-provider'> {
    try {
      await this.http.request(
        access,
        `/accounts/${access.accountId}/tokens/${encodeURIComponent(tokenId)}`,
        'Cloudflare token revoke',
        { method: 'DELETE' },
      );
      return 'confirmed';
    } catch (error) {
      if (error instanceof CloudflareApiError && error.status === 404) return 'confirmed';
      return isCloudflarePermissionRejection(error) ? 'failed-provider' : 'pending-provider';
    }
  }
}
