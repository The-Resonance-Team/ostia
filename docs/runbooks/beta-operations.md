# Beta operations: invites, provisioning and abuse limits

## Admission

Two ways into the beta, both enforced by the onboarding gate
(`apps/api/src/platform/beta/beta-admission.ts`):

1. **Invite.** A platform admin calls `POST /beta/invites` for an email. The
   token is returned once and stored as a SHA-256 hash; give it to the user out
   of band. The onboarding call redeems it with `betaInviteToken`.
2. **Admin provisioning.** An email in `OSTIA_PLATFORM_ADMINS` (comma
   separated, lowercased) onboards without a token.

`OSTIA_BETA_ADMISSION=open` disables the gate for a local or QA deployment;
the default is invite-only. `GET /beta` reports `required` and whether the
caller is a platform admin.

Invite management is under the tenant host and needs a signed-in operator whose
email is a platform admin:

| Method | Path                | Effect                                  |
| ------ | ------------------- | --------------------------------------- |
| GET    | `/beta`             | Rules, limits, retention, admin flag    |
| GET    | `/beta/invites`     | Live and past invites (never the token) |
| POST   | `/beta/invites`     | Create one: `{ email, role? }`          |
| DELETE | `/beta/invites/:id` | Revoke a live invite                    |

## Abuse limits

Per user and per Workspace, fixed windows, enforced before quota evidence in
`QuotaAdmission.admit`. A denial is recorded as an admission with reason
`abuse-limit` and its counters commit with the decision. Numbers are in
`apps/api/src/platform/abuse/abuse-limits.ts` (reviewed like the Provider
quota policies, ADR 0013):

| Operation          | Per user     | Per Workspace |
| ------------------ | ------------ | ------------- |
| `quota.admit`      | 120 / minute | 600 / minute  |
| `access-key.issue` | 10 / minute  | 30 / minute   |
| `credential.write` | 30 / minute  | 120 / minute  |
| `mcp.call`         | 120 / minute | 600 / minute  |
| `export.create`    | 3 / hour     | 10 / hour     |
| `deletion.request` | 3 / day      | 3 / day       |

Background jobs (the `system` actor) are not limited. Counters live in
`abuse_limit_counters` and are exported with the Workspace data.

## Support flow

1. A user writes to the maintainers; ask for the tenant host and the
   `x-request-id` of a failing request (it is on every API response).
2. Check `GET /diagnostics` on the deployment, then the dashboards and the
   request-id filter (`docs/runbooks/observability.md`).
3. For a quota problem, compare `GET /quotas` with the Provider's own usage
   page; a stale allowance shows its measurement time.
4. For a lost Workspace, export or deletion request, confirm the owner's email
   and act on the record: `GET /workspace/exports` / `GET /workspace/deletion`.
5. Record the outcome in the Wave 8 tracking issue. Escalate a data-loss
   suspicion to the release owner before deleting or restoring anything.
