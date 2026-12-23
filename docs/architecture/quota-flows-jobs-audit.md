# Quota admission, Flow lifecycle, jobs and audit

Wave 2.3 shared invariants. The code lives in `apps/api/src/platform/`:

- `quota/` - the snapshot contract, the PostgreSQL ledger and the admission path.
- `flows/` - the versioned Flow catalog, lifecycle transitions and idempotent key operations.
- `jobs/` - durable background jobs with leases and a fenced runner.
- `audit/` - the audit append boundary and the delivery outbox.

The schema is `packages/db/migrations/0004_expand_wave2_invariants.sql` (expand) with
`packages/db/migrations/contract/0005_contract_audit_event_key.sql` (contract, a later
release). Providers connect to these interfaces from Wave 3 onward; the shared
UI is not part of this wave.

## Quota

A Provider measures usage for one entitlement. Admission trusts a number only
when the whole tuple matches:

| Field                      | Meaning                                                            |
| -------------------------- | ------------------------------------------------------------------ |
| `scope`                    | Stable entitlement identity. Accounts sharing it share one ledger. |
| `metric`                   | What is counted (`requests`, `credits`, `bandwidth`, ...).         |
| `unit`                     | The unit the Provider measured. A different unit is not evidence.  |
| `window`                   | `fixed` (both ends), `rolling` (lookback) or `lifetime`.           |
| `limit`                    | Allowance for the window, from the Provider snapshot.              |
| `used`                     | Provider-measured consumption at `observedAt`.                     |
| `observedAt` / `expiresAt` | Measurement time and the end of freshness.                         |
| `source` / `revision`      | Which collector answered, and which evidence revision.             |

The **ledger identity is Workspace + scope + metric + window**. Two Provider
accounts that report the same entitlement write one counter, not two.

`QuotaAdmission.admit` runs in one Workspace transaction:

1. Replay a recorded decision for the attempt id (idempotency).
2. Read the latest snapshot for the identity.
3. Deny on missing evidence, stale evidence, a different unit or a different
   window. A pinned route is explained but not exempt.
4. Reconcile the snapshot into the counter before reserving: the Provider
   number is the baseline (ADR 0011), so usage it already reports is never
   oversubscribed by a stale local counter. Reconciliation only raises
   confirmed usage; a lagging read is recorded as drift.
5. Reserve with one guarded statement:
   `update quota_counters set reserved = reserved + $n where ... and used + reserved + $n <= capacity returning ...`.
   Capacity comes from the snapshot in the same transaction.
6. Write the admission record (reason, evidence, remaining before/after) and
   the audit event in the same transaction.

Settlement after dispatch:

- `confirm` turns the hold into `used` (the provider's actual count when known).
- `release` returns the hold.
- `ambiguous` keeps the hold: the Provider may have consumed it. A repeated
  dispatch id is recorded once, and a later confirm or release resolves it.

Reconciliation never lowers confirmed usage from a Provider read, because a
lagging read would over-admit: a higher Provider count raises `used`; a lower
one is recorded as drift. Older evidence is ignored.

The ledger is append-only: a correction is a new entry, and a database trigger
refuses `UPDATE`, `DELETE` and `TRUNCATE` on `quota_ledger`.

## Flow lifecycle

The catalog is versioned and immutable once published. Publishing a revision
registers new Flows as `disabled`; it never changes an existing Flow's state.

`disabled -> enabled -> disabled` and either state `-> retired`. Retired is
terminal and reserves the ID forever (`flow_reserved_ids`). Every real change
appends one `flow_transitions` row with actor, reason and a monotonic
`state_version`; asking for the current state is a no-op with no second audit
row.

Keys are versioned per Workspace and Flow and are never deleted. Grant, rotate,
revoke and expiry each record an idempotency key: a retry returns the recorded
result, a different request under the same key is a conflict, and a repeated
operation adds no key and no audit row. Retirement blocks new grants and keeps
existing keys until `revokeAllForFlow` confirms revocation.

## Jobs

`JobQueue` stores one row per Workspace, kind and idempotency key. A claim is:

```sql
update jobs set status = 'running', lease_owner = $worker,
  lease_expires_at = now() + make_interval(secs => $lease), attempts = attempts + 1
where id = (
  select id from jobs
  where workspace_id = $workspace
    and (status = 'queued' or (status = 'running' and lease_expires_at < now()))
    and available_at <= now() and attempts < max_attempts
  order by available_at, id limit 1 for update skip locked
)
returning ...
```

Completion and failure carry `lease_owner` and `attempts`, so a worker that
lost its lease cannot write a late result. A handler claims each effect with
`job_effects` before applying it: a job reclaimed after a crash skips effects
that already committed. This is the Wave 1.3 lease evidence applied to the
product schema.

## Audit

`AuditLog.append` redacts metadata, writes `audit_events` and the
`audit_outbox` row in the caller's transaction. The outbox is delivered at
least once by a leasing dispatcher; the sink deduplicates by the globally
unique `event_key`. A metadata value whose key looks secret is replaced, never
stored.

## Invariants

| #   | Invariant                                            | Enforced by                                          | Test                                |
| --- | ---------------------------------------------------- | ---------------------------------------------------- | ----------------------------------- |
| Q1  | Admission never exceeds capacity under concurrency   | guarded `UPDATE` + row lock                          | quota: race, stress                 |
| Q2  | A missing or expired snapshot denies                 | admission checks before reserve                      | quota: missing, expired, pinned     |
| Q3  | Unit and window must match the evidence              | identity comparison                                  | quota: incompatible                 |
| Q4  | One attempt holds at most once                       | `quota_reservations` unique attempt                  | quota: replay                       |
| Q5  | An ambiguous dispatch keeps its hold                 | `ambiguous` ledger entry                             | quota: ambiguous                    |
| Q6  | Accounts sharing a scope share one counter           | ledger identity                                      | quota: shared entitlement           |
| Q7  | Reconciliation never lowers confirmed usage          | `reconcile` drift branch                             | quota: reconciliation               |
| F1  | Retired IDs are never reused                         | `flow_reserved_ids` + publish check                  | flow: reserved                      |
| F2  | Every state change is audited once                   | `flow_transitions` unique `(flow_id, state_version)` | flow: transitions                   |
| F3  | A repeated key operation returns its record          | `flow_key_operations` primary key                    | flow: idempotency, concurrent grant |
| J1  | A lease is exclusive                                 | `SKIP LOCKED`                                        | jobs: lease                         |
| J2  | A stale worker cannot complete                       | fencing on owner and attempt                         | jobs: lease, crash                  |
| J3  | A reclaimed job applies its effect once              | `job_effects` primary key                            | jobs: crash reclaim                 |
| A1  | State change and audit commit together               | same transaction                                     | audit: rollback                     |
| A2  | Delivery is at least once, deduplicated by event key | outbox + sink                                        | audit: retry, duplicate             |
| M1  | The previous app runs on the expanded schema         | additive expand                                      | migration: rollback                 |
| M2  | The contract step closes the old shape               | `NOT NULL`, no default                               | migration: contract                 |

## Connecting in Waves 3-5

- Providers' collectors call `QuotaAdmission.reconcile` / `recordSnapshot` with
  measured evidence instead of ad-hoc counters.
- Every dispatch route (gateway, MCP, Flow run) calls `admit` before the
  Provider call and `confirm`, `release` or `ambiguous` after it.
- Flow definitions come from the Wave 3-5 Provider modules; `FlowKeys`
  replaces the per-Provider key issuance bookkeeping.
- Collector refreshes, audit delivery and revocation retries run as `jobs`.
- The quota and Flow read models the dashboard shows are built from
  `quota_admissions`, `quota_ledger` and `flow_transitions`.
