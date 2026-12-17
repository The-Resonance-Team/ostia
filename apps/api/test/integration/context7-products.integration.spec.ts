import { describe, expect, test } from 'bun:test';
import type { Context7Usage } from '@ostia/contracts';
import { context7PersonalTeamspace } from '../../src/modules/context7/connection/teamspace';
import { Context7Documentation } from '../../src/modules/context7/products/documentation';
import { Context7Ledgers } from '../../src/modules/context7/products/ledger';
import { context7UsageReport } from '../../src/modules/context7/products/usage';
import { CONTEXT7_FIXTURE, context7Upstream } from '../support/fixtures/context7-upstream';

const cutoff = Date.parse('2026-12-15T00:00:00.000Z');

async function teamspace(
  key: string,
  fetch: (url: string, init?: RequestInit) => Promise<Response>,
) {
  const response = await fetch('https://context7.com/api/v2/teamspaces', {
    headers: { authorization: `Bearer ${key}` },
  });
  return context7PersonalTeamspace(await response.json());
}

describe('Context7 upstream replay', () => {
  test('two credentials in one teamspace share one ledger', async () => {
    const upstream = context7Upstream('shared-teamspace');
    const first = await teamspace(CONTEXT7_FIXTURE.key, upstream.fetch);
    const second = await teamspace(CONTEXT7_FIXTURE.otherKey, upstream.fetch);
    expect(first?.id).toBe(CONTEXT7_FIXTURE.teamspace);
    expect(second?.id).toBe(first?.id);

    const ledgers = new Context7Ledgers();
    const firstLedger = ledgers.bind('default', first!.id);
    const secondLedger = ledgers.bind('alias', second!.id);
    expect(secondLedger.scope).toBe(firstLedger.scope);
    expect(ledgers.reserve(first!.id, 'attempt-a', 1, 1)).toBe('reserved');
    expect(ledgers.reserve(second!.id, 'attempt-b', 1, 1)).toBe('insufficient');
    expect(ledgers.summaries()).toEqual([
      {
        scope: 'context7:teamspace:team-fixture',
        teamspace: CONTEXT7_FIXTURE.teamspace,
        credentials: ['alias', 'default'],
      },
    ]);
  });

  test('separate teamspaces are separate ledgers and an ambiguous key is unverified', async () => {
    const separate = context7Upstream('separate-teamspaces');
    const ledgers = new Context7Ledgers();
    ledgers.bind('default', (await teamspace(CONTEXT7_FIXTURE.key, separate.fetch))!.id);
    ledgers.bind('work', (await teamspace(CONTEXT7_FIXTURE.otherKey, separate.fetch))!.id);
    expect(ledgers.summaries()).toHaveLength(2);

    const ambiguous = context7Upstream('ambiguous');
    expect(await teamspace(CONTEXT7_FIXTURE.key, ambiguous.fetch)).toBeUndefined();
  });

  test('usage is measured against the free plan and shared ledger scope', async () => {
    const upstream = context7Upstream('shared-teamspace');
    const response = await upstream.fetch('https://context7.com/api/v2/usage', {
      headers: { authorization: `Bearer ${CONTEXT7_FIXTURE.key}` },
    });
    expect(
      context7UsageReport(
        'default',
        (await response.json()) as Context7Usage,
        cutoff,
        'context7:teamspace:team-fixture',
      ),
    ).toMatchObject({
      measured: true,
      plan: 'free',
      limit: 1_000,
      used: 412,
      headroomPercent: 58.8,
      ledger: 'context7:teamspace:team-fixture',
    });
  });

  test('a documentation search maps ranked snippets and an empty answer stays empty', async () => {
    const upstream = context7Upstream('shared-teamspace');
    const result = await new Context7Documentation({ fetch: upstream.fetch }).search(
      CONTEXT7_FIXTURE.key,
      'default',
      { query: 'bun sqlite' },
    );
    expect(result).toEqual({
      account: 'default',
      empty: false,
      results: [
        { title: 'Code', content: 'const a = 1;' },
        { title: 'Info', content: 'second' },
      ],
    });

    const empty = context7Upstream('no-docs');
    expect(
      await new Context7Documentation({ fetch: empty.fetch }).search(
        CONTEXT7_FIXTURE.key,
        'default',
        { query: 'unknown' },
      ),
    ).toEqual({ account: 'default', empty: true, results: [] });
  });

  test('a 429 is replayable and a timeout is not', async () => {
    const limited = context7Upstream('rate-limit');
    const rateLimited = await new Context7Documentation({ fetch: limited.fetch })
      .search(CONTEXT7_FIXTURE.key, 'default', { query: 'x' })
      .catch((error: unknown) => error);
    const { context7Replay } = await import('../../src/modules/context7/connection/errors');
    expect(context7Replay(rateLimited)).toMatchObject({
      action: 'retry',
      markLedgerExhausted: true,
    });
    const timedOutUpstream = context7Upstream('timeout');
    const timedOut = await new Context7Documentation({
      fetch: timedOutUpstream.fetch,
      timeoutMs: 10,
    })
      .search(CONTEXT7_FIXTURE.key, 'default', { query: 'x' })
      .catch((error: unknown) => error);
    expect(context7Replay(timedOut)).toMatchObject({ action: 'stop', markLedgerExhausted: false });
  });
});
