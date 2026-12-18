# Abuse limits

Per-user, per-Workspace and per-operation limits checked at admission, before
any Provider quota is touched.

## Why the policy lives in code

The limits are versioned constants in
`apps/api/src/platform/abuse/abuse-policy.ts`, reviewed like Provider quota
policy (ADR 0013). Stored data can never widen a limit, and a deployment cannot
change one through a request. An operator changes a limit by changing that
file and shipping a release.

## How a request is decided

`RequestAdmission` (`apps/api/src/platform/abuse/request-admission.ts`):

1. Check the abuse counters for the operation: one fixed window per user and
   one per Workspace. Each check is one guarded upsert
   (`count < limit` in the `ON CONFLICT ... DO UPDATE`), so concurrent
   requests cannot both take the last slot.
2. If any check is over its limit, refuse with `429` and
   `retryAfterSeconds`. No quota is read or reserved.
3. Otherwise, if the request spends a Provider entitlement, call the quota
   allocator (`QuotaAdmission`). It records the decision in
   `quota_admissions` and the reservation in `quota_ledger` / `quota_reservations`.
4. After the operation, confirm or release the reservation.

Counters are PostgreSQL rows (`abuse_limit_counters`), so the limit holds
across API processes and restarts. Windows are aligned to the epoch: every
process computes the same boundary without shared state.

## The limits

| Operation            | Per user | Per Workspace | Window |
| -------------------- | -------- | ------------- | ------ |
| `account.export`     | 5        | 5             | 1 hour |
| `account.delete`     | 3        | 3             | 1 hour |
| `beta.invite.create` | 60       | -             | 1 hour |
| `beta.invite.list`   | 120      | -             | 1 hour |
| `beta.invite.revoke` | 60       | -             | 1 hour |
| `beta.provision`     | 30       | -             | 1 hour |
| `beta.purge`         | 10       | -             | 1 hour |

The beta administration surface has no tenant user; its subject is the stable
name `beta-admin`, so rotating hosts does not reset the counter.

## Operations

- A `429` body carries `retryAfterSeconds` and the operation name.
- Counters are pruned by `POST /beta/admin/purge` seven days after their
  window starts.
- To investigate, query `abuse_limit_counters` by subject id and operation;
  it stores ids and counts, never request content or email addresses.
