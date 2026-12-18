import { createHash } from 'node:crypto';
import { ControlRecords } from '../operations/control-records';
import type { QuotaKey } from './quota-counter';

export type QuotaDrift = {
  metric: string;
  endsAt: string | null;
  expected: number;
  providerUsed: number;
  source: string;
};

export async function reportQuotaDrift(
  records: ControlRecords,
  scope: QuotaKey,
  identity: string,
  drift: QuotaDrift,
) {
  const key = createHash('sha256')
    .update(JSON.stringify([identity, drift.metric, drift.endsAt]))
    .digest('hex');
  const existing = await records.read<{ observations: number; status: string }>('drift', key);
  if (existing?.value.status === 'posted' || existing?.value.status === 'sending') return;
  const observations = (existing?.value.observations ?? 0) + 1;
  const version = existing?.version ?? 0;
  const url = discordForumUrl();
  const tag = process.env.CONTROL_QUOTA_BUG_TAG;
  const send = observations >= 2 && url && /^\d{17,20}$/.test(tag ?? '');
  const status = send ? 'sending' : 'open';
  if (
    !(await records.write('drift', key, version, { ...drift, scope, observations, status })) ||
    !send
  )
    return;
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(8_000),
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        thread_name: `Quota discrepancy · ${scope.provider} / ${scope.account}`.slice(0, 100),
        applied_tags: [tag],
        allowed_mentions: { parse: [] },
        content: [
          `${scope.provider} / ${scope.capability} · account ${scope.account}`,
          `${drift.metric}: Control confirmed at least ${drift.expected}. Provider reports ${drift.providerUsed}.`,
          drift.endsAt ? `Quota window ends ${drift.endsAt}.` : 'Lifetime quota window.',
          drift.source,
        ].join('\n'),
      }),
    });
  } catch {
    // Without a receipt, the post may exist. Keep the claim for an operator to reconcile.
    return;
  }
  if (!response.ok && response.status >= 500) return;
  const receipt = (response.ok ? await response.json().catch(() => null) : null) as {
    channel_id?: string;
  } | null;
  if (response.ok && !receipt?.channel_id) return;
  await records.write('drift', key, version + 1, {
    ...drift,
    scope,
    observations,
    status: response.ok ? 'posted' : 'open',
    ...(receipt?.channel_id ? { thread: receipt.channel_id } : {}),
  });
}

function discordForumUrl() {
  try {
    const url = new URL(process.env.CONTROL_QUOTA_DISCORD_WEBHOOK ?? '');
    if (
      url.origin !== 'https://discord.com' ||
      url.username ||
      url.password ||
      url.hash ||
      !/^\/api(?:\/v10)?\/webhooks\/\d{17,20}\/[\w-]{25,}$/.test(url.pathname)
    )
      return undefined;
    url.search = '?wait=true';
    return url;
  } catch {
    return undefined;
  }
}
