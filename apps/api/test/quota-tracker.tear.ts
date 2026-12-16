// Model test for QuotaTracker + QuotaCounter: the counter window, the
// exhaustion marker and the headroom formula are exercised against the real
// classes, with a fake usage source and a fake clock.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { choice, expect, host, test, type Choice } from '@anomaly/tear/mbt';

import type { Capability } from '../src/providers/capability';
import type { ProviderName } from '../src/providers/provider';
import type { QuotaSnapshot, QuotaUsage } from '../src/quotas/quota';
import { QuotaCounter } from '../src/quotas/quota-counter';
import { EXHAUSTED_FOR_MS, QuotaTracker } from '../src/quotas/quota-tracker';

const START = 1_700_000_000_000;
const WINDOW_MS = 10_000;
const PROVIDERS: readonly ProviderName[] = ['cloudflare', 'vercel'];
const CAPABILITIES: readonly Capability[] = ['network', 'notifications'];

function keyOf(provider: ProviderName, capability: Capability): string {
  return `${provider}:${capability}`;
}

type QuotaApp = {
  tracker: QuotaTracker;
  counter: QuotaCounter;
  dir: string;
  clock: { now: number };
  sources: Map<string, QuotaUsage | undefined>;
};

type Action =
  | { kind: 'use'; provider: ProviderName; capability: Capability }
  | { kind: 'exhaust'; provider: ProviderName; capability: Capability }
  | { kind: 'advance'; ms: number }
  | { kind: 'source'; provider: ProviderName; capability: Capability; usage: QuotaUsage | null }
  | { kind: 'snapshot'; provider: ProviderName; capability: Capability };

type Reply =
  | { kind: 'use'; provider: ProviderName; capability: Capability; used: number }
  | { kind: 'exhaust'; provider: ProviderName; capability: Capability }
  | { kind: 'advance'; ms: number }
  | { kind: 'source'; provider: ProviderName; capability: Capability }
  | { kind: 'snapshot'; provider: ProviderName; capability: Capability; snapshot: QuotaSnapshot };

type Ref = {
  used: Record<string, number>;
  windowStart: number;
  exhaustedUntil: Record<string, number>;
  source: Record<string, QuotaUsage | undefined>;
};

/** Mirror QuotaCounter's window rollover in the oracle. */
function normalize(state: Ref, now: number): void {
  if (now - state.windowStart >= WINDOW_MS) {
    state.windowStart = now;
    state.used = {};
  }
}

const quotaHost = host<QuotaApp, Action, Reply, { used: Record<string, number> }>({
  open: () => {
    const dir = mkdtempSync(join(tmpdir(), 'quota-tear-'));
    const clock = { now: START };
    const counter = new QuotaCounter(join(dir, 'quota.json'), () => new Date(clock.now), WINDOW_MS);
    const sources = new Map<string, QuotaUsage | undefined>();
    const source = {
      name: 'fake',
      fetchUsage: async (provider: ProviderName, capability: Capability) =>
        sources.get(keyOf(provider, capability)),
    };
    const tracker = new QuotaTracker(counter, [source], 0, () => clock.now);
    return { tracker, counter, dir, clock, sources };
  },
  act: async (app, action) => {
    switch (action.kind) {
      case 'use': {
        app.tracker.recordUse(action.provider, action.capability);
        return {
          kind: 'use',
          provider: action.provider,
          capability: action.capability,
          used: app.counter.used(action.provider, action.capability),
        };
      }
      case 'exhaust': {
        await app.tracker.markExhausted(action.provider, action.capability);
        return { kind: 'exhaust', provider: action.provider, capability: action.capability };
      }
      case 'advance': {
        app.clock.now += action.ms;
        return { kind: 'advance', ms: action.ms };
      }
      case 'source': {
        app.sources.set(keyOf(action.provider, action.capability), action.usage ?? undefined);
        return { kind: 'source', provider: action.provider, capability: action.capability };
      }
      case 'snapshot': {
        return {
          kind: 'snapshot',
          provider: action.provider,
          capability: action.capability,
          snapshot: await app.tracker.snapshot(action.provider, action.capability),
        };
      }
    }
  },
  observe: (app) => ({
    used: Object.fromEntries(
      PROVIDERS.flatMap((provider) =>
        CAPABILITIES.map((capability) => [
          keyOf(provider, capability),
          app.counter.used(provider, capability),
        ]),
      ),
    ),
  }),
  close: (app) => rmSync(app.dir, { recursive: true, force: true }),
});

export default test<Action, Ref, { quota: typeof quotaHost }>({
  id: 'quota-tracker',
  description: 'counter window, exhaustion marker and headroom formula',
  maxSteps: 30,
  hosts: { quota: quotaHost },
  state: () => ({ used: {}, windowStart: START, exhaustedUntil: {}, source: {} }),
  choices: (w): Choice<Action>[] => [
    ...PROVIDERS.flatMap((provider) =>
      CAPABILITIES.flatMap((capability) => {
        const key = keyOf(provider, capability);
        const source = w.state.source[key];
        return [
          choice({ kind: 'use', provider, capability }, 4),
          choice({ kind: 'snapshot', provider, capability }, 3),
          choice({ kind: 'exhaust', provider, capability }, 1),
          source
            ? choice(
                {
                  kind: 'source',
                  provider,
                  capability,
                  usage: {
                    limit: source.limit,
                    used: source.used + 5,
                    remaining: Math.max(0, source.limit - source.used - 5),
                  },
                },
                2,
              )
            : choice(
                {
                  kind: 'source',
                  provider,
                  capability,
                  usage: { limit: 100, used: 10, remaining: 90 },
                },
                2,
              ),
          source
            ? choice({ kind: 'source', provider, capability, usage: null }, 1)
            : choice({ kind: 'advance', ms: 1_000 }, 1),
        ];
      }),
    ),
    choice({ kind: 'advance', ms: 1_000 }, 2),
    choice({ kind: 'advance', ms: WINDOW_MS }, 1),
    choice({ kind: 'advance', ms: EXHAUSTED_FOR_MS }, 1),
  ],
  act: (w, action) => {
    const now = w.apps.quota.clock.now;
    normalize(w.state, now);
    if (action.kind === 'use') {
      const key = keyOf(action.provider, action.capability);
      w.state.used[key] = (w.state.used[key] ?? 0) + 1;
    } else if (action.kind === 'exhaust') {
      w.state.exhaustedUntil[keyOf(action.provider, action.capability)] = now + EXHAUSTED_FOR_MS;
    } else if (action.kind === 'source') {
      w.state.source[keyOf(action.provider, action.capability)] = action.usage ?? undefined;
    } else if (action.kind === 'advance') {
      normalize(w.state, now + action.ms);
    }
    w.hosts.quota.send(action);
  },
  reply: (w, _sent, raw) => {
    const reply = raw as Reply;
    const now = w.apps.quota.clock.now;
    if (reply.kind === 'use') {
      expect(reply.used, 'counter-used').toEqual(
        w.state.used[keyOf(reply.provider, reply.capability)] ?? 0,
      );
    }
    if (reply.kind === 'snapshot') {
      const key = keyOf(reply.provider, reply.capability);
      const snapshot = reply.snapshot;
      if ((w.state.exhaustedUntil[key] ?? 0) > now) {
        expect(snapshot.headroomPercent, 'exhausted-headroom').toEqual(0);
        expect(snapshot.usage, 'exhausted-usage').toEqual({ limit: 0, used: 0, remaining: 0 });
        return;
      }
      const source = w.state.source[key];
      if (!source) {
        expect(snapshot.headroomPercent, 'unknown-headroom').toEqual(null);
        expect(snapshot.usage, 'unknown-usage').toEqual(null);
        return;
      }
      const used = Math.max(source.used, w.state.used[key] ?? 0);
      const remaining = Math.max(0, source.limit - used);
      expect(snapshot.usage, 'usage').toEqual({ limit: source.limit, used, remaining });
      expect(snapshot.headroomPercent, 'headroom').toEqual((remaining / source.limit) * 100);
    }
  },
  check: (w) => {
    for (const provider of PROVIDERS) {
      for (const capability of CAPABILITIES) {
        const key = keyOf(provider, capability);
        expect(w.snapshots.quota.used[key], `counter-${key}`).toEqual(w.state.used[key] ?? 0);
      }
    }
  },
});
