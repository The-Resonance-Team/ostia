# Support flow

Best-effort support for the free beta. There is no SLA; the draft operational
targets are availability 99.5%/month for the administration path, RPO 24h and
RTO 4h.

## Intake

The beta user reports through the agreed channel (the beta mailing list or the
Ostia issue tracker for reproducible product bugs). Ask for:

- The Workspace subdomain and the signed-in email (never a password or token).
- What they did, what they expected and what happened.
- The time, the request id from the response/log line, and the screen.
- For a data request: whether they want an export or deletion.

Never ask for a secret. If one was pasted, treat it as compromised: revoke the
key and reissue.

## Triage

| Signal                   | First check                                     | Runbook                                            |
| ------------------------ | ----------------------------------------------- | -------------------------------------------------- |
| Cannot sign in           | Invite state, identity provider, handoff host   | [subdomain onboarding](../onboarding/subdomain.md) |
| 429                      | `abuse_limit_counters` for the operation        | [abuse limits](../operations/abuse-limits.md)      |
| Quota / allowance        | Quota admission reason and Provider snapshot    | [observability](./observability.md)                |
| Export or delete request | `workspace_exports`, `account_deletions`        | [retention](../operations/retention.md)            |
| Proxy or TCP failure     | Proxy health and upstream reachability          | [proxy](./proxy.md)                                |
| Production incident      | Deploy guard, staging evidence, rollback target | [staging](./staging.md)                            |

## Data requests

- **Export**: the user generates it in Settings -> Account data (or
  `POST /account/export`). It expires after the TTL; regenerate instead of
  storing a copy.
- **Deletion**: the user confirms in Settings (or `DELETE /account`). Routing
  and sign-in stop at once; the purge happens after the retention window
  (`POST /beta/admin/purge`). An operator restore during the window needs the
  user's consent recorded in the ticket.

## Close-out

Reply with what was changed or found, what the user should do, and whether the
ticket is a product bug (file it in the tracker with the request id and
redacted evidence). Never include a token, credential value or full customer
document in a ticket or a chat.
