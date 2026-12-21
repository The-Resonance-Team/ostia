# Analytics read model

Wave 5.4 moves the dashboard's Overview, Quotas, History, collectors, routing
trace, health and Settings reads onto one read model. The HTTP contract is the
one the ported screens already use (`packages/contracts`); the source is the
platform's stored evidence in PostgreSQL, never a live Provider call.

## Where it lives

| Piece                                               | Path                                                          |
| --------------------------------------------------- | ------------------------------------------------------------- |
| Coverage and chart semantics (pure)                 | `apps/api/src/analytics/coverage.ts`                          |
| Stored-evidence queries                             | `apps/api/src/analytics/read-model.ts`                        |
| Trace, readiness, health, settings, accounts, audit | `apps/api/src/analytics/control-read-model.ts`                |
| HTTP surface                                        | `apps/api/src/analytics/analytics.controller.ts`              |
| Redacted export                                     | `apps/api/src/analytics/export.ts`                            |
| Schema additions                                    | `packages/db/migrations/0007_expand_analytics_read_model.sql` |

Every query runs inside `SqlDatabase.withWorkspace`, so row-level security is
the tenant boundary. A screen refresh is a read: the collector job is the only
writer of measurements.

## Scope identity

The ledger identity is Workspace + scope + metric + window. A scope the
dashboard can group is written as `provider:capability:account`
(`apps/api/src/analytics/scope.ts`); an unnamed account is `default`. A scope
that does not follow the convention is not guessed into a Provider row - the
export still carries it verbatim.

## Coverage semantics

One scope is judged from three facts: whether a Credential exists, the latest
snapshot per metric and window, and the last collector run for that scope.

| Status     | Reason                  | Meaning                                                         |
| ---------- | ----------------------- | --------------------------------------------------------------- |
| blocked    | `no-credentials`        | No stored Credential for this Provider, Capability and Account. |
| blocked    | `outside-pin`           | A global routing pin names another Provider.                    |
| blocked    | `allowance-exhausted`   | A fresh measurement has no remaining allowance.                 |
| ready      | `low-allowance`         | Fresh, with less than 20% headroom.                             |
| ready      | `ready`                 | Fresh and routable.                                             |
| unmeasured | `collector-not-run`     | No measurement and no collector run ever recorded.              |
| unmeasured | `collector-error`       | No measurement and the last collector run failed.               |
| unmeasured | `no-verified-allowance` | A collector ran but verified no allowance.                      |
| unmeasured | `stale-allowance`       | A measurement exists but expired or its window ended.           |

`headroomPercent` is null when nothing fresh exists; the fail-closed
`headroom` is then 0, never a hopeful 100. `coverage.lastMeasuredAt` keeps the
last number even when it is stale, so the screen can say "measured Nov 20"
instead of showing a gap with no explanation. `coverage.freshness`
(`fresh`/`stale`/`missing`), `coverage.resetAt` and `coverage.drift` carry the
range fact, the next window reset and the latest Provider/Control difference.

## Allowance, derived usage and units

- The Provider snapshot is the baseline (ADR 0011).
- Derived usage is `max(counter.used + counter.reserved, provider.used)`:
  confirmed Control use plus in-flight holds, never below the Provider number.
- A counter never lowers a Provider read. A lower Provider number is recorded
  as drift in the ledger (`kind = 'reconcile'`) and shown beside the scope.
- Every metric keeps its own unit and window. The chart's metric selector keys
  on `metric/window/unit`, so requests, credits and bytes are never drawn on
  one axis.

## Collector last success

`collector_runs` stores one row per attempt with a redacted error. The report's
`collector` is the newest attempt, newest success and newest error across the
Workspace; each scope carries its own. The Analytics header shows the last
success and warns when it is older than an hour. A Workspace that never ran a
collector answers `null`, and the screen says so.

### What does not exist yet: the collector that writes it

Nothing in the product writes the Workspace-scoped `collector_runs` table
(migration 0007) or its quota snapshots today; the integration tests insert the
rows they read. The only periodic writer is the ported `QuotaSampler` in
`apps/api`, which belongs to the single-operator design: it samples every
10 minutes into the local `Observations` store, a SQLite file with one
`collector_runs` row (`id = 1`), and it does not start when hosted state is
configured. `apps/worker` has no job loop (`run()` throws).

A multi-tenant collector therefore still has to be designed and built. It must:

- take `acquireWriterLock` (`apps/worker/src/scheduler-lock.ts`) so a second
  scheduler refuses to run, which is what the cutover preflight and
  `post-cutover.mjs` count;
- walk the Workspaces and read each one's Credentials under its own key, with
  Row Level Security set to that Workspace;
- write one `collector_runs` row per scope and attempt, with a redacted error
  and the snapshots the report reads;
- retry and back off through the existing job leases (migration 0004) rather
  than a timer.

Until it exists a hosted Workspace's scopes answer unmeasured with
`collector-not-run`, and the cutover runbook keeps the scheduler step **PENDING (product)**.

## Export and redaction

`GET /analytics/export` returns the same report the screen shows as CSV or
JSON. Redaction is structural: a key that names a secret loses its value and an
authorization scheme inside a message is masked. Scope labels stay because they
identify the allowance, not a secret. The web Export button uses the same rule
on the client.

## Browser matrix

`apps/web/e2e/read-model-matrix.spec.ts` covers the six states on Analytics,
Quotas and Settings:

| State    | Analytics             | Quotas                               | Settings                   |
| -------- | --------------------- | ------------------------------------ | -------------------------- |
| loading  | held `GET /analytics` | held `GET /quotas`                   | held `GET /settings`       |
| empty    | no series             | no surface or report                 | no configured limit        |
| partial  | measured + unmeasured | measured + unmeasured + unconfigured | runtime + some limits      |
| stale    | expired measurement   | expired allowance                    | quota window already ended |
| error    | 500 from the API      | 503 from the API                     | 500 from the API           |
| disabled | missing credentials   | every surface unconfigured           | Credential store absent    |

The ported `analytics.spec.ts` and `quotas.spec.ts` run in the same Playwright
project; `docs/qa` screenshots are not committed (they go to `.scratch/`).

## Remaining work

The legacy Control composition (Credential adapter registry, capability
adapters, hosted state) is still replace-owned outside this scope, so the
dashboards that depend on those registries keep their honest unavailable state
until their waves land. Quota admission stays the one admission path; this read
model only projects what the ledger and snapshots already store.
