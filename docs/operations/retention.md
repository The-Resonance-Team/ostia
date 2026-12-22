# Data retention

What Ostia keeps, for how long, and what an operator configures.

## Configuration

| Variable                       | Meaning                                                                     | Default                 |
| ------------------------------ | --------------------------------------------------------------------------- | ----------------------- |
| `OSTIA_ACCOUNT_RETENTION_DAYS` | Restorable window after an account deletion request                         | 30                      |
| `OSTIA_EXPORT_TTL_SECONDS`     | Download window of a generated account export                               | 86400 (24h)             |
| `OSTIA_BETA_ADMIN_TOKEN`       | Bearer token for the beta administration surface (invite, provision, purge) | empty: surface disabled |

They are read by `platformConfigFromEnv` and documented with the other
platform variables in [../architecture/workspace-identity.md](../architecture/workspace-identity.md).

## Account deletion

1. `DELETE /account` with `{"confirm":"delete"}` records the request.
   - A Workspace where the user is the only member is marked deleted
     (`workspaces.deleted_at`): host routing and sign-in stop at once.
   - In a shared Workspace a member leaves; an owner must transfer ownership
     first (409).
   - Sessions and pending handoff codes are revoked.
2. The data stays in place for the retention window. During it an operator can
   restore by clearing `deleted_at`/`purge_after` on the Workspace and user.
3. `POST /beta/admin/purge` (scheduled by the deployment) hard-deletes every
   Workspace and user whose window ended. Tenant tables cascade from the
   Workspace, and `account_deletions` keeps hash-only evidence with its
   `purged_at` timestamp.

Backups: the managed PostgreSQL point-in-time-recovery window keeps a copy
after the purge, for the provider's configured period (see the staging
runbook). That copy is for disaster recovery, not for serving, and expires
with the backup policy.

## Exports

An export is generated once and stored as a tenant row in
`workspace_exports` with `expires_at`. After the TTL the API refuses it and a
later request in the same Workspace prunes it. Exports contain Credential
metadata, never values.

## Other data

| Data                                       | Retention                                            |
| ------------------------------------------ | ---------------------------------------------------- |
| Audit events and outbox                    | Life of the Workspace; deleted with it               |
| Quota counters, admissions, ledger         | Life of the Workspace; ledger is append-only         |
| Quota snapshots                            | Superseded ones pruned after 90 days; newest kept    |
| Collector runs                             | Pruned after 14 days                                 |
| Abuse limit counters                       | Pruned by the purge 7 days after their window starts |
| Identity sessions, handoff codes, sessions | TTL in the row (minutes to 12 hours)                 |
| Beta invites                               | Kept as admission history; revocable until accepted  |

The repository is public: no real customer data, secret or hostname belongs in
it. Tests use fake fixtures only.
