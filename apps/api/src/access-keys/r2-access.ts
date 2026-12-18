import { BadGatewayException, BadRequestException, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { AccessKeyCreate, R2BucketDetail, R2Jurisdiction } from '@ostia/contracts';
import { CredentialAdapters } from '../credentials/credential-adapters';
import {
  cloudflareAuth,
  cloudflareCandidatesOf,
  isCloudflareAuthRejection,
  type CloudflareAuth,
} from '../credentials/cloudflare-auth';
import { cloudflarePage } from '../capabilities/http';
import { CLOUDFLARE_API_BASE } from '../capabilities/storage/cloudflare-r2.adapter';

type R2Request = Extract<AccessKeyCreate, { type: 'r2' }>;
type TokenGroup = { id: string; name: string };
export type R2TokenIntent = {
  accountId: string;
  name: string;
  resource: string;
  groupId: string;
  expiresAt: string;
  startedAt: number;
};

export function r2Endpoint(accountId: string, jurisdiction: R2Jurisdiction) {
  return `https://${accountId}${jurisdiction === 'default' ? '' : `.${jurisdiction}`}.r2.cloudflarestorage.com`;
}

@Injectable()
export class R2Access {
  constructor(private readonly credentials: CredentialAdapters) {}

  private config(account: string) {
    if (
      !this.credentials.accounts('cloudflare').includes(account) ||
      !this.credentials.isConfigured('cloudflare', 'storage', account)
    )
      throw new BadRequestException('Connect Cloudflare R2 for this account first');
    const credentials = this.credentials.get('cloudflare', 'storage', account);
    const accountId = credentials.cloudflareAccountId;
    if (!/^[a-f0-9]{32}$/i.test(accountId))
      throw new BadRequestException('Cloudflare Account ID is invalid');
    return {
      accountId,
      token: cloudflareAuth(credentials),
      issuer: cloudflareAuth(credentials, 'cloudflareR2IssuerToken') || cloudflareAuth(credentials),
      base: `${CLOUDFLARE_API_BASE}/accounts/${accountId}`,
    };
  }

  private originalConfig(preferred: string, expectedAccountId: string) {
    const accounts = this.credentials.accounts('cloudflare');
    const account = [preferred, ...accounts.filter((label) => label !== preferred)].find(
      (label) =>
        accounts.includes(label) &&
        this.credentials.isConfigured('cloudflare', 'storage', label) &&
        this.credentials.get('cloudflare', 'storage', label).cloudflareAccountId ===
          expectedAccountId,
    );
    if (account === undefined)
      throw new BadRequestException('Reconnect the original Cloudflare account to manage this key');
    return this.config(account);
  }

  async details(
    account: string,
    bucket: string,
    jurisdiction: R2Jurisdiction,
  ): Promise<R2BucketDetail> {
    const { accountId, token, base } = this.config(account);
    const bucketPath = `${base}/r2/buckets/${encodeURIComponent(bucket)}`;
    const sections = [
      ['Bucket properties', ''],
      ['Custom domains', '/domains/custom'],
      ['Managed public domain', '/domains/managed'],
      ['CORS', '/cors'],
      ['Lifecycle', '/lifecycle'],
      ['Object locks', '/lock'],
    ] as const;
    return {
      endpoint: r2Endpoint(accountId, jurisdiction),
      sections: await Promise.all(
        sections.map(async ([label, path]) => {
          try {
            const { result } = await cloudflarePage<unknown>(
              fetch,
              bucketPath + path,
              token,
              label,
              {
                redirect: 'error',
                signal: AbortSignal.timeout(6500),
                headers: { 'cf-r2-jurisdiction': jurisdiction },
              },
            );
            return { label, status: 'available' as const, data: result ?? null };
          } catch {
            return { label, status: 'unavailable' as const };
          }
        }),
      ),
    };
  }

  async issue(
    input: R2Request,
    tokenName = input.label,
    beforeCreate?: (intent: R2TokenIntent) => Promise<void>,
    expectedAccountId?: string,
  ) {
    const { accountId, token, issuer, base } = this.config(input.account);
    if (expectedAccountId && accountId.toLowerCase() !== expectedAccountId)
      throw new BadRequestException('The original Cloudflare account is unavailable');
    try {
      await cloudflarePage(
        fetch,
        `${base}/r2/buckets/${encodeURIComponent(input.bucket)}`,
        token,
        'R2 bucket lookup',
        {
          redirect: 'error',
          signal: AbortSignal.timeout(8000),
          headers: { 'cf-r2-jurisdiction': input.jurisdiction },
        },
      );
    } catch {
      throw new BadGatewayException(
        'Cloudflare could not read this bucket in the selected jurisdiction',
      );
    }
    const permission = input.permission === 'read' ? 'Read' : 'Write';
    const groupName = `Workers R2 Storage Bucket Item ${permission}`;
    try {
      const { result: groups } = await cloudflarePage<TokenGroup[]>(
        fetch,
        `${base}/tokens/permission_groups?name=${encodeURIComponent(groupName)}`,
        issuer,
        'Cloudflare token permissions',
        { redirect: 'error', signal: AbortSignal.timeout(8000) },
      );
      const group = groups.find(({ name, id }) => name === groupName && /^[a-f0-9]{32}$/i.test(id));
      if (!group) throw new Error('Permission group unavailable');
      const policyResource = `com.cloudflare.edge.r2.bucket.${accountId}_${input.jurisdiction}_${input.bucket}`;
      // Cloudflare account tokens require a UTC timestamp with whole seconds.
      const expiresOn = new Date(input.expiresAt).toISOString().replace(/\.\d{3}Z$/u, 'Z');
      await beforeCreate?.({
        accountId,
        name: tokenName,
        resource: policyResource,
        groupId: group.id,
        expiresAt: expiresOn,
        startedAt: Date.now(),
      });
      const { result } = await cloudflarePage<{ id: string; value: string }>(
        fetch,
        `${base}/tokens`,
        issuer,
        'Cloudflare token creation',
        {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(8000),
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            name: tokenName,
            expires_on: expiresOn,
            policies: [
              {
                effect: 'allow',
                resources: { [policyResource]: '*' },
                permission_groups: [{ id: group.id }],
              },
            ],
          }),
        },
      );
      if (!/^[a-f0-9]{32}$/i.test(result.id) || !result.value)
        throw new Error('Invalid Cloudflare response');
      return {
        type: 'r2' as const,
        accountId,
        bucket: input.bucket,
        endpoint: r2Endpoint(accountId, input.jurisdiction),
        accessKeyId: result.id,
        secretAccessKey: createHash('sha256').update(result.value).digest('hex'),
        region: 'auto' as const,
      };
    } catch {
      throw new BadGatewayException(
        'Cloudflare could not issue the R2 key. Check Account API Tokens permissions for this account.',
      );
    }
  }

  async recoverToken(account: string, intent: R2TokenIntent) {
    const { accountId, issuer, base } = this.config(account);
    if (accountId !== intent.accountId) return undefined;
    const reports = await Promise.allSettled(
      cloudflareCandidatesOf(issuer).map((candidate) => this.findTokens(base, [candidate], intent)),
    );
    if (reports.every((report) => report.status === 'rejected')) throw reports[0]?.reason;
    const found = new Set(
      reports.flatMap((report) => (report.status === 'fulfilled' ? [...report.value] : [])),
    );
    return found.size === 1 ? { accountId, tokenId: [...found][0]! } : undefined;
  }

  private async findTokens(base: string, issuer: CloudflareAuth, intent: R2TokenIntent) {
    type ListedToken = {
      id: string;
      name: string;
      issued_on?: string;
      expires_on?: string;
      policies?: {
        effect: string;
        resources?: Record<string, unknown>;
        permission_groups?: TokenGroup[];
      }[];
    };
    const found = new Set<string>();
    for (let page = 1; page <= 20; page++) {
      const url = `${base}/tokens?page=${page}&per_page=50`;
      const { result, resultInfo } = await cloudflarePage<ListedToken[]>(
        fetch,
        url,
        issuer,
        'Cloudflare account token list',
        {
          signal: AbortSignal.timeout(8_000),
          redirect: 'error',
        },
      );
      for (const token of result) {
        const issued = Date.parse(token.issued_on ?? '');
        const policy = token.policies?.[0];
        if (
          token.name !== intent.name ||
          !/^[a-f0-9]{32}$/i.test(token.id) ||
          !(issued >= intent.startedAt - 5_000 && issued <= intent.startedAt + 60_000) ||
          Date.parse(token.expires_on ?? '') !== Date.parse(intent.expiresAt) ||
          token.policies?.length !== 1 ||
          policy?.effect !== 'allow' ||
          Object.keys(policy.resources ?? {}).length !== 1 ||
          policy.resources?.[intent.resource] !== '*' ||
          policy.permission_groups?.length !== 1 ||
          policy.permission_groups[0]?.id !== intent.groupId
        )
          continue;
        found.add(token.id);
      }
      const lastPage =
        resultInfo?.total_pages === undefined ? result.length < 50 : page >= resultInfo.total_pages;
      if (lastPage) return found;
    }
    return new Set<string>();
  }

  async roll(input: R2Request, expectedAccountId: string, tokenId: string) {
    const { accountId, issuer, base } = this.originalConfig(input.account, expectedAccountId);
    const { result } = await cloudflarePage<string>(
      fetch,
      `${base}/tokens/${encodeURIComponent(tokenId)}/value`,
      issuer,
      'Cloudflare token roll',
      { method: 'PUT', redirect: 'error', signal: AbortSignal.timeout(8000) },
    );
    if (typeof result !== 'string' || !result)
      throw new BadGatewayException('Cloudflare did not confirm key rotation');
    return {
      type: 'r2' as const,
      accountId,
      bucket: input.bucket,
      endpoint: r2Endpoint(accountId, input.jurisdiction),
      accessKeyId: tokenId,
      secretAccessKey: createHash('sha256').update(result).digest('hex'),
      region: 'auto' as const,
    };
  }

  async revoke(account: string, expectedAccountId: string, tokenId: string) {
    const { issuer, base } = this.originalConfig(account, expectedAccountId);
    const candidates = cloudflareCandidatesOf(issuer);
    let missing = 0;
    for (const { value } of candidates) {
      const response = await fetch(`${base}/tokens/${encodeURIComponent(tokenId)}`, {
        method: 'DELETE',
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
        headers: { authorization: `Bearer ${value}` },
      }).catch(() => null);
      if (response?.ok) return;
      if (response?.status === 404) missing += 1;
      else if (!response || !isCloudflareAuthRejection(response.status)) break;
    }
    if (missing > 0 && missing === candidates.length) return;
    throw new BadGatewayException(
      'Cloudflare could not revoke this key. Check Account API Tokens Write access.',
    );
  }
}
