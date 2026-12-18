# Data retention and deletion

Every window below is configuration with a default; the code reads it from the
environment at startup (`apps/api/src/platform/account/account-data.ts`).

## Windows

| Data                               | Default                         | Config                          | What happens                                                                               |
| ---------------------------------- | ------------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------ |
| Workspace export documents         | 1 hour                          | `OSTIA_EXPORT_TTL_SECONDS`      | `GET /workspace/exports/:id` refuses an expired row; the row stays until a cleanup pass.   |
| Workspace after a deletion request | 30 days                         | `OSTIA_DELETION_RETENTION_DAYS` | The owner can still export or cancel; `bun run purge` hard-deletes it after `purge_after`. |
| Audit events (normal operation)    | 365 days                        | `OSTIA_AUDIT_RETENTION_DAYS`    | Documented policy for the audit sink; the append-only table is never edited by the app.    |
| Rows in one export                 | 10,000 per audited/ledger table | `OSTIA_EXPORT_ROW_LIMIT`        | A larger Workspace gets the newest rows and the cap is written into the document.          |
| PostgreSQL backups                 | PITR window + daily dump        | Provider plan                   | ADR 0020; the restore drill is recorded in `docs/runbooks/slo.md`.                         |

Beta invites expire after 14 days by default (`OSTIA_BETA_INVITE_TTL_SECONDS`).

## What an export contains

The Workspace profile and hosts, members (email and display name), Credential
**addresses** with key versions, access-key and MCP grant metadata, Flow keys
and idempotency records, quota snapshots/counters/reservations/admissions/
ledger, jobs, audit events, sessions (host and timestamps, never token hashes)
and abuse-limit counters.

It never contains a Credential value, a wrapped data key, a bearer token or its
hash. The document is stored as one JSONB row with its byte count and SHA-256
checksum.

## What a deletion does

1. `POST /workspace/deletion` (owner only) records the request, sets
   `workspaces.purge_after`, and audits `account.deletion.requested`.
2. Until the purge the Workspace stays usable on purpose, so the owner can take
   an export or `DELETE /workspace/deletion` to cancel.
3. `bun run purge` (in `apps/api`, with `DATABASE_URL`) deletes every Workspace
   whose window ended. The `workspaces` row is the root and every tenant table
   references it `ON DELETE CASCADE`; the CLI prints the purged ids as JSON.
4. Backups keep the data until the provider's PITR window and daily dumps rotate
   out; a restore after a purge brings the Workspace back, so the purge is not a
   cryptographic erase.

Run the purge from a scheduler, e.g. daily:

```sh
cd apps/api && DATABASE_URL=... bun run purge
```

## Exceptions

- The audit trail of a purged Workspace is purged with it (the cascade). If a
  deployment needs audit records to outlive the Workspace, ship the audit
  outbox to an external sink first (`docs/architecture/quota-flows-jobs-audit.md`).
- Provider-side resources (buckets, keys) created through Ostia stay at the
  Provider unless they are revoked first; deleting a Workspace does not reach
  into a Provider account.
