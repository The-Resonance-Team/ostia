# Use managed PostgreSQL for durable state with guarded reservations and fenced job leases

> **Status:** Accepted (2026-12-16, maintainer approved).
> [0023](./0023-free-only-hosting.md) retains the PostgreSQL contracts but
> prohibits purchasing a managed plan or trial. A free database and its backup
> limits must be verified; the production PITR requirement remains unmet.

## Context

Durable SaaS state needs uniqueness, transactions, locking, tenant scoping and
a restorable backup. Hub's D1 state is the migration source. The spike measured
reservation concurrency, job leases, logical export/import, a restore drill and
row-level security on PostgreSQL 18.7
([evidence](../history/wave1/13-spikes.md#spike-2---postgresql-reservations-job-leases-exportimport-and-restore)).

## Decision

Use managed PostgreSQL as the durable state store, with these rules:

- **Reservations** are one guarded statement inside a transaction:
  `update quota set reserved = reserved + $n where id = $id and used + reserved + $n <= capacity returning ...`.
  Never read the counter and write it back in a separate step.
- **Jobs** are claimed with `FOR UPDATE SKIP LOCKED` over queued or expired
  leases, carry `lease_expires_at`, and are completed with a fencing condition
  on the lease owner and attempt number.
- **Tenant context** is set with `SET LOCAL app.workspace_id` inside every
  transaction, never with a session-level `SET`. Connect as a non-owner role and
  keep row-level security as defense in depth behind the application filter.
- **Backups** are the provider's point-in-time restore plus a daily logical
  dump, and the restore is verified by per-table counts and digests.

## Consequences

- The measured restore drill was 5.713 s RTO for a 217 MB database; the managed
  PITR drill is still pending a paid instance.
- A naive read-then-write oversubscribed a capacity-20 quota to 32 and leaked
  1088 reservations in the same test, so the guarded form is mandatory.
- Connection poolers must preserve `SET LOCAL` semantics in transaction mode.
- Transactions around reservations and jobs must stay short to avoid blocking
  vacuum.
- The managed plan's connection, storage and PITR limits must be checked before
  purchase.
