# SLO and error budgets (draft)

Status: **draft for the beta**. The targets are the ones the Wave 8 plan asks
us to measure; they are confirmed only after the load test and the cost review
of Wave 1/8 (source spec, Wave 8 gate). Nothing here is a contractual SLA.

## Targets

| SLO                     | SLI                                            | Target  | Window     | Error budget     | Owner           |
| ----------------------- | ---------------------------------------------- | ------- | ---------- | ---------------- | --------------- |
| Admin-path availability | Share of admin requests answered without a 5xx | 99.5%   | 30 days    | 0.5% (~3 h 36 m) | platform-oncall |
| Recovery point (RPO)    | Age of the newest restorable backup            | <= 24 h | continuous | none             | release-owner   |
| Recovery time (RTO)     | Time from restore start to a serving API       | <= 4 h  | per drill  | none             | release-owner   |

The availability target applies to the **admin path**, not to every byte: a
user who can sign in and open the console is the product being promised. The
static surfaces (`/health`, `/ready`, `/version`, `/metrics`) and the
unauthenticated auth redirects are measured separately as diagnostics, because
they answer even when the admin path is broken.

## Admin path

A request is an admin request when the ingress resolved it to a tenant
(subdomain) and it reached a controller other than the static surfaces. In
practice that is every path under `/workspace`, `/settings`, `/quotas`,
`/analytics`, `/access-keys`, `/mcp-access`, `/flows`, `/proxy`, plus the
tenant `/auth/handoff` exchange. The path list is enforced by the router, not
copied into this document; the measurement query excludes the static surfaces
by name.

A request is **good** when it returns a status below 500. A 4xx is a client or
permission answer, not an outage; a 401 caused by an expired session is not an
availability failure. A request that never gets a response (timeout, reset) is
a failure.

## How the availability SLI is measured

Three overlapping sources, so a silent failure cannot hide:

1. **Request logs.** `requestTelemetry` emits one `http.request` record per
   completed request with `requestId`, `path`, `status` and `durationMs`.
   The monthly rollup counts admin-path records and divides good by total:

   ```logql
   sum(count_over_time({job="ostia-api", environment="$environment"} | json
     | path!~"/health|/ready|/version|/metrics|/auth/.*"
     | status < 500 [30d]))
   /
   sum(count_over_time({job="ostia-api", environment="$environment"} | json
     | path!~"/health|/ready|/version|/metrics|/auth/.*" [30d]))
   ```

   The same query over a short range is the live dashboard panel; the 30-day
   value is the budget.

2. **Synthetic smoke.** `scripts/observability/synthetic-smoke.mjs` runs from
   outside the platform every 5 minutes against a test Workspace. It probes
   wildcard TLS, the auth callback, quota collection and the job queue, and
   each failing probe counts as unavailable minutes for the surface it
   covers, even when no user request arrived.
3. **Readiness.** The `/ready` probe (blackbox, see
   `docs/runbooks/observability.md`) is a dependency check. A sustained
   readiness failure is downtime for the admin path whether or not traffic
   noticed it.

The budget for a 30-day window at 99.5% is 0.5% of the window: 3 hours
36 minutes of full unavailability, or proportionally more partial error.

## Burn-rate alerts

Error budget consumed = (bad / total) / 0.005. The rules in
`infra/observability/alerts/rules.yml` page on the standard two windows:

| Burn  | Threshold | Window | Meaning                       | Alert                                  |
| ----- | --------- | ------ | ----------------------------- | -------------------------------------- |
| 14.4x | 7.2% bad  | 30 m   | The month's budget in ~2 days | `OstiaApiErrorRateFastBurn` (critical) |
| 6x    | 3% bad    | 6 h    | The month's budget in ~5 days | `OstiaApiErrorRateSlowBurn` (warning)  |

The metric-level alerts see all HTTP traffic because the API counters carry a
status but not a path; the request-log SLI above is the narrower truth and is
what the monthly review uses. Until route labels exist, treat the alert as an
upper bound, not as the SLO value.

## RPO and RTO

**RPO <= 24 h** is measured as `now - newest restorable point`:

- the managed PostgreSQL provider's continuous PITR window, plus
  the daily logical dump (ADR 0020);
- a timestamp exported by the backup job as
  `ostia_backup_last_success_timestamp_seconds` (textfile collector);
- `OstiaBackupStale` fires when the age exceeds 24 h. A stale backup is a
  write freeze decision, not a warning to ignore.

**RTO <= 4 h** is measured by a restore drill, recorded with a date and
duration:

1. Take the newest backup (or PITR point) into a fresh PostgreSQL instance.
2. Run the migration check (`bun run migrate` reports nothing pending).
3. Start the API against it and wait for `GET /ready` to answer 200.
4. Record start and end timestamps, the database size and the operator in
   this document (or the issue that asked for the drill).

The Wave 1.3 local drill restored 217 MB in 5.7 s; that number is a floor for
the mechanism, not the managed-PITR RTO, which is still pending a paid
instance. The 4 h target covers provisioning, DNS, secret access and the
verification step, not only the copy.

## Budget policy

- At 50% consumed: no risky change without a second reviewer; prefer rollback
  over forward-fix.
- At 100% consumed: freeze feature merges on the admin path until the cause is
  fixed and a clean window runs; the exception is a fix for the outage.
- RPO/RTO misses have no budget: they are incident findings until the drill
  passes again.

## Review

Monthly: platform-oncall records the availability, the consumed budget, the
newest backup age and the last drill duration in the Wave 8 tracking issue.
Targets are re-confirmed or changed with the measured numbers, never silently.
