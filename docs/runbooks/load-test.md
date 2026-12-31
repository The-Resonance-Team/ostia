# Bounded load test

Status: **harness committed, one run measured on the development machine**.
These numbers show the shape of the beta path and its first bottlenecks; they
are not a capacity plan for the hosting platform.

## What it measures

`scripts/observability/load-test.mjs` creates a throwaway PostgreSQL
database from `DATABASE_URL`, applies the repository migrations, boots the real
API in-process and drives three things:

1. **Onboarding**: one Workspace per identity through `WorkspaceStore.onboard`
   (advisory lock, user/Workspace/membership/domain inserts, audit row), with
   bounded concurrency.
2. **Contended onboarding**: five concurrent calls for the _same_ identity.
   The advisory lock must serialize them: exactly one Workspace is created and
   every call returns it.
3. **Request concurrency**: a mixed run against `/workspace/current` (host
   routing + session + membership), `/quotas` (the admin read path) and
   `/ready` (a PostgreSQL dependency check), with keep-alive connections.

The caps in `scripts/observability/load-stats.mjs` (50 Workspaces, 10
concurrent requests, 30 seconds) exist because this machine is shared and has
OOM'd under load before. A run above a cap is refused, not clamped.

```sh
cd apps/api   # Bun must apply the API tsconfig for the decorators
bun ../../scripts/observability/load-test.mjs \
  --database-url postgres://ostia:ostia@127.0.0.1:5432/ostia_test \
  --workspaces 20 --onboarding-concurrency 5 \
  --concurrency 3 --duration-seconds 10 --contention 5
```

The script drops its throwaway database unless `--keep-database` is given.

## Run of 2026-12-18

Host: Linux, 16 cores, 31.8 GB RAM, PostgreSQL 17 on the same machine, Bun
1.4.5. The host was shared with other agent workloads (load average in the
hundreds), so treat the tail numbers as indicative; the run itself was clean
(no failed requests).

| Measurement                        | Calls | p50          | p95     | p99     | Max     |
| ---------------------------------- | ----- | ------------ | ------- | ------- | ------- |
| Onboarding (concurrency 5)         | 20    | 4.7 ms       | 16.8 ms | 18.1 ms | 18.1 ms |
| Contended onboarding, one identity | 5     | wall 11.3 ms | -       | -       | -       |
| `/workspace/current`               | 5,205 | 1.6 ms       | 2.7 ms  | 5.0 ms  | 9.0 ms  |
| `/quotas`                          | 3,123 | 3.6 ms       | 5.6 ms  | 8.1 ms  | 21.1 ms |
| `/ready`                           | 2,080 | 4.0 ms       | 5.5 ms  | 7.6 ms  | 12.9 ms |

Totals: 10,408 requests in 10.0 s at concurrency 3 = **1,040 req/s**, 0 errors,
every response 200. All 20 onboards created a Workspace; the contended run
created exactly one and all five calls returned the same `workspaceId`.

## Bottlenecks

- **`/quotas` is the slowest read path** (p95 5.6 ms against 2.7 ms for a
  session-only route). It assembles the report for every Provider scope (46 in
  this catalog) and decorates it with routing eligibility and collector state;
  that work grows with the catalog, not with the user.
- **Onboarding has a 3.6x tail** (p95 16.8 ms vs p50 4.7 ms). The per-identity
  `pg_advisory_xact_lock` plus the slug unique index are the serialization
  points; distinct identities do not block each other, but one identity's
  retries queue behind each other by design.
- **Same-identity onboarding is linear by design**: five concurrent calls took
  11.3 ms and produced one Workspace, not five. The lock is the correctness
  mechanism, so this is a cost to accept, not remove.
- **`/ready` opens a fresh PostgreSQL connection per probe**
  (`stateProbe` constructs and closes a `SQL` client per check), so it costs
  more than the session route for a trivial `SELECT 1`. Under a saturated host
  it is the first path to hit its 3 s timeout: one 503 was seen on `/ready` in
  an earlier run while the machine was overloaded. A pooled probe is the
  obvious follow-up if readiness timeouts matter.
- Provider calls are not in this run: the adapters would add upstream latency
  and are bounded by their own timeouts, not by this loop.

## What the numbers do not prove

- Nothing about a hosted runtime or the Singapore network (ADR 0021, 0023):
  the API and PostgreSQL shared one machine. The paid bundle in the superseded
  ADR 0019 is not the active hosting plan.
- Nothing about multi-worker behaviour: this is one Bun process and one
  database pool.
- Nothing about real Provider latency, real users or a real browser session;
  sessions were created through the store, not through the identity provider.
- The host was shared, so absolute milliseconds are soft; the ratios between
  the three endpoints and the onboarding tail are the durable observations.
