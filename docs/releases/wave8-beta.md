# Wave 8.3 beta operations - release notes

Status: free beta, 2026-12-18. These notes cover the beta operations change
(issue #73): admission, abuse limits, account data and the beta UI.

## What a beta user sees

- **Invite-only access.** Sign-in works only for an invited email or an
  identity an administrator provisioned. There is no public sign-up.
- **One Personal Workspace** on its own subdomain, `<slug>.<base domain>`
  (ADR 0022). The Overview opens with a **Free beta** card that states the
  rules: one Workspace, invite only, fair-use limits, export/delete at any
  time, best-effort support.
- **Settings -> Control -> Account data** shows the signed-in email, the
  Workspace and role, the retention terms, one-button export, and account
  deletion behind a typed confirmation.
- The rest of the console is the ported Hub UI: the same components and
  behavior, with only this beta description added.

## Beta admission

Two ways in, both administrator-driven:

| Path         | How                                                      | Result                                                                                                                  |
| ------------ | -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Invite       | `POST /beta/admin/invites` with an email                 | A one-time token; sign-in with `/auth/sign-in?invite=<token>` creates the user and Personal Workspace on first callback |
| Provisioning | `POST /beta/admin/provision` with issuer, subject, email | The identity's Workspace is created immediately (idempotent)                                                            |

The administration routes require `Authorization: Bearer $OSTIA_BETA_ADMIN_TOKEN`.
With no token configured the routes answer 404. Invite tokens are stored as
SHA-256 hashes and shown once.

## Abuse limits

Admission checks abuse limits before any quota is touched. A refused request
answers `429` with `retryAfterSeconds`; a request that passes and spends a
Provider entitlement then goes through the quota allocator, which records the
decision and reservation in `quota_admissions` and `quota_ledger`.

| Operation            | Per user | Per Workspace | Window |
| -------------------- | -------- | ------------- | ------ |
| `account.export`     | 5        | 5             | 1 hour |
| `account.delete`     | 3        | 3             | 1 hour |
| `beta.invite.create` | 60       | -             | 1 hour |
| `beta.invite.list`   | 120      | -             | 1 hour |
| `beta.invite.revoke` | 60       | -             | 1 hour |
| `beta.provision`     | 30       | -             | 1 hour |
| `beta.purge`         | 10       | -             | 1 hour |

The policy lives in code (`apps/api/src/platform/abuse/abuse-policy.ts`) and
changes through review, like Provider quota policy (ADR 0013). The full table
and the reason for code-owned limits are in
[../operations/abuse-limits.md](../operations/abuse-limits.md).

## Account export and deletion

- **Export** (`POST /account/export`) generates a JSON document for the
  current Workspace: profile, Workspace, Credential metadata (address and
  version, never a value), Account metadata, gateway/MCP/Flow key metadata,
  quota counters and counts, jobs, collectors, preferences and the latest 500
  audit events. The document is stored for `OSTIA_EXPORT_TTL_SECONDS`
  (default 24 hours) and then refused.
- **Deletion** (`DELETE /account` with `{"confirm":"delete"}`) immediately
  stops the Workspace's host routing and sign-in and revokes sessions. Data
  stays restorable for `OSTIA_ACCOUNT_RETENTION_DAYS` (default 30 days), then
  the administrator purge hard-deletes it. Backups may keep a copy for the
  provider's point-in-time-recovery window; see
  [../operations/retention.md](../operations/retention.md).

## Documentation

- [Subdomain onboarding](../onboarding/subdomain.md)
- [Access-key migration](../migration/access-keys.md)
- [Retention](../operations/retention.md)
- [Abuse limits](../operations/abuse-limits.md)
- [Support flow](../runbooks/support.md)

## Known limitations

- Subdomain onboarding and DNS/TLS setup are operator steps, not self-service.
- Support is best effort: there is no SLA in the beta (the draft targets are
  availability 99.5%/month, RPO 24h, RTO 4h).
- Purge runs from the administrator endpoint (`POST /beta/admin/purge`); the
  deployment schedules it.
