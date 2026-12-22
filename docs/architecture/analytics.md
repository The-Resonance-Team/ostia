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

### The collector that writes it

The Workspace-scoped `collector_runs` table and the quota snapshots are written
by the quota collector in `apps/api` (`src/quotas/collectors/`). It runs as a
background writer inside the API process when `OSTIA_COLLECTOR=1`; it is off by
default, so tests and local runs never measure in the background. Turning it on
without `DATABASE_URL` is a boot error.

- **One writer.** It takes the advisory lock `ostia:collector:writer`
  (`src/platform/jobs/writer-lock.ts`) and keeps it. Every other replica stays
  on standby and asks again on its next tick, so a crashed writer is replaced
  within one interval. Before each tick the writer checks that its own session
  still holds the lock, because the server frees it silently when a connection
  dies. The cutover preflight and `post-cutover.mjs` count the holders.
- **Every ten minutes and once at start,** it walks the Workspaces that are not
  being deleted, one at a time. One Workspace failing never stops the next, a
  tick that starts while another runs does nothing, and shutdown stops between
  Workspaces and hands the lock back.
- **Per Account.** For each Account that has every Credential field a collector
  reads, it opens the Credential under that Workspace's own key (Row Level
  Security set to the Workspace), asks the Provider's usage endpoint, and stores
  the verified answer as quota snapshots on the scope
  `provider:capability:account`, one per metric and window. The revision is the
  observation instant, so a later run is newer evidence even when the counters
  did not move; otherwise a healthy scope would go stale. A Provider that
  reports only its reset instant gets a window start derived from it (one day,
  one week or one calendar month earlier), which keeps the ledger key of one
  period stable.
- **One `collector_runs` row per attempt.** A failed attempt stores one of a
  fixed set of sentences (a rejected Credential with its HTTP status, a rate
  limit, a timeout, an unopenable Credential, an answer that did not verify the
  free allowance, or a generic failure), never text from the Provider or from a
  library. An answer that does not verify the free allowance is a failed run,
  not a measurement: the scope keeps its last evidence until it expires and then
  shows stale. Runs older than 14 days are deleted.
- **Snapshots keep 90 days of history.** After each collection a snapshot older
  than 90 days is deleted only when a newer one exists for the same scope,
  metric and window, so the newest evidence of every window stays however old
  it is and the report shows stale rather than unknown. A snapshot that a
  counter, a ledger entry or an admission decision points at also stays: those
  rows hold a foreign key to it.
- **First slice:** Context7 requests, Resend email, Firecrawl Search credits
  and Upstash Redis bandwidth (`COLLECTED_PAIRS` in
  `workspace-collector.module.ts`). Another measured Provider joins by adding
  its pair there. Upstash stores one email and key for the whole Account, so
  its Credential is read from the shared scope.

The ported single-operator `QuotaSampler` is a different thing: it samples into
a local SQLite file and does not start when hosted state is configured.

Still open: Workspaces are measured one after another, and the measurements
have never run against a real Provider Account, which is the `live` column of
the conformance matrix.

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
