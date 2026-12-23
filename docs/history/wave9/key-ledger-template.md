# Wave 9 key and grant ledger (template)

> Ticket: [#78](https://github.com/The-Resonance-Team/ostia/issues/78) (Wave 9.1).
> Used by [#79](https://github.com/The-Resonance-Team/ostia/issues/79) and
> [#80](https://github.com/The-Resonance-Team/ostia/issues/80).
> Runbook: [cutover.md](../../runbooks/cutover.md).

One row per key, grant, token, Credential or dispatch ownership that must be
reissued, moved, verified or revoked during the Hub to Ostia cutover. Copy this
template to the working ledger in the private cutover record (not this public
repository until it is redacted) and keep the values that are secret in the
secret store. The ledger records identifiers, fingerprints and evidence only:
**never a secret value, a full token, a password or a raw Provider response
that contains one**.

The ledger is complete when every row has a terminal status and an evidence
link, or is `blocked` with a named owner and a reason. Rows are never deleted:
an item that does not apply becomes `not-applicable` with a reason, and a
retired item keeps its row.

## Status model

```text
needed -> reissued -> client-updated -> verified -> revoke-pending -> revoked
any state -> blocked (owner + reason)
blocked -> <previous state> once the blocker clears (note the reason and evidence)
any state -> retired | not-applicable
```

| Status           | Meaning                                                                  | Required fields         |
| ---------------- | ------------------------------------------------------------------------ | ----------------------- |
| `needed`         | The item must change; the old path is still in use.                      | Old ref, owner          |
| `reissued`       | The new key or grant exists; the old one is still valid.                 | New ref, evidence       |
| `client-updated` | Every consumer uses the new item; the old one is still valid but unused. | Evidence per consumer   |
| `verified`       | A real read (and write where safe) passed with the new item.             | Evidence                |
| `revoke-pending` | The issuer and consumer moved; the old item waits for revocation.        | Old ref, owner          |
| `revoked`        | The issuer confirmed revocation of the old item.                         | Evidence                |
| `retired`        | The item no longer exists at the issuer; there is nothing to revoke.     | Evidence or issuer note |
| `blocked`        | Cannot proceed; a decision or credential is missing.                     | Owner, reason           |
| `not-applicable` | Reviewed and does not apply to this cutover.                             | Reason in notes         |

## What to inventory

Fill one row per item, not one per client: the same key used by two clients is
one key row with both consumers listed, while two keys for one client are two
rows.

| Source                                  | Rows                                                                    |
| --------------------------------------- | ----------------------------------------------------------------------- |
| Hub gateway API keys                    | One per key, from the Hub access-log inventory (never the value).       |
| MCP OAuth authorizations                | One per MCP client and authorization.                                   |
| Flow keys                               | One per Flow key that is issued or rotated.                             |
| Provider-native tokens (for example R2) | One per token, with the Provider as issuer.                             |
| Imported Credentials that reconnect     | One per Credential address that the import marked reconnect.            |
| Service tokens (proxy status, admin)    | One per token that is rotated for the cutover.                          |
| Scheduler dispatch ownership            | One row: Hub collector to Ostia scheduler.                              |
| Snapshot encryption / KMS keys          | Availability only, in [Operator inputs](#operator-inputs); not a grant. |

## Ledger

Replace the example rows. `Old ref` and `New ref` are key ids, client ids,
token ids, grant ids or fingerprint prefixes - never the secret itself.

| ID    | Item                            | Kind            | Issuer       | Consumer       | Scope                     | Old ref              | New ref                 | Status   | Owner            | Evidence     |
| ----- | ------------------------------- | --------------- | ------------ | -------------- | ------------------------- | -------------------- | ----------------------- | -------- | ---------------- | ------------ |
| KL-01 | Example: tester CLI gateway key | gateway key     | Hub -> Ostia | `tester-cli`   | Workspace, read           | `key: fixture-01`    | `key: fixture-11`       | verified | Platform/release | example link |
| KL-02 | Example: MCP client consent     | MCP OAuth grant | Hub -> Ostia | `mcp-client-a` | Workspace, Read           | `client: fixture-2`  | `grant: fixture-12`     | revoked  | Product owner    | example link |
| KL-03 | Example: R2 native token        | native key      | Cloudflare   | worker         | Account fixture           | `token: fixture-3`   | `token: fixture-13`     | blocked  | API/data         | example link |
| KL-04 | Example: imported Credential    | Credential      | Hub -> Ostia | API            | Workspace/Account fixture | `address: fixture/c` | `address: fixture/c v1` | verified | API/data         | example link |
| KL-05 | Example: scheduler ownership    | ownership       | Hub -> Ostia | worker         | Workspace                 | `hub-collector`      | `ostia-scheduler`       | needed   | Platform/release | example link |

Template rows:

| ID    | Item | Kind | Issuer | Consumer | Scope | Old ref | New ref | Status | Owner | Evidence |
| ----- | ---- | ---- | ------ | -------- | ----- | ------- | ------- | ------ | ----- | -------- |
| KL-06 |      |      |        |          |       |         |         |        |       |          |
| KL-07 |      |      |        |          |       |         |         |        |       |          |
| KL-08 |      |      |        |          |       |         |         |        |       |          |
| KL-09 |      |      |        |          |       |         |         |        |       |          |
| KL-10 |      |      |        |          |       |         |         |        |       |          |

## Evidence rules

- An evidence link points to a durable, redacted artifact: a PR or issue
  comment, a committed note, or a path in the secret-managed bucket. A local
  `.scratch/` path is temporary and must be copied somewhere durable first.
- Acceptable evidence: the command name and its result, a request id, a status
  code, a timestamp, a key id or fingerprint prefix, an audit event id, or a
  screenshot path.
- Not acceptable: a token value or fragment, a password, a full Provider API
  response, a connection string with a password, or "works" with no artifact.
- Revocation evidence names the issuer that confirmed it (Hub, Ostia or the
  Provider) and the time.

## Operator inputs

Values only the maintainer can supply. None is committed to the repository.

| Input                                      | Needed for                                           | Where it lives     | Owner            | Status                   |
| ------------------------------------------ | ---------------------------------------------------- | ------------------ | ---------------- | ------------------------ |
| Hub state key                              | Opening the export snapshot                          | Secret store       | Maintainer       | **PENDING (maintainer)** |
| Snapshot export key (`OSTIA_EXPORT_KEY`)   | Encrypting the export and importing it               | Secret store       | Maintainer       | **PENDING (maintainer)** |
| Hub Credentials document master key        | Key transfer during import                           | Secret store       | Maintainer       | **PENDING (maintainer)** |
| Ostia KMS keyring and active key version   | Re-sealing Credentials                               | Deployment secret  | Maintainer       | **PENDING (maintainer)** |
| Provider credentials for native revocation | Revoking R2 and other tokens                         | Secret store       | Maintainer       | **PENDING (maintainer)** |
| Hub admin credential for revocation        | Revoking old Hub gateway keys and MCP authorizations | Secret store       | Maintainer       | **PENDING (maintainer)** |
| Staging domain, IdP and TLS                | Steps 1 and 4 of the runbook                         | GitHub environment | Platform/release | **PENDING (staging)**    |
| Production database, KMS and OAuth values  | Production deploy                                    | GitHub environment | Maintainer       | **PENDING (maintainer)** |

## Roll-up

| Status           | Count |
| ---------------- | ----- |
| `needed`         |       |
| `reissued`       |       |
| `client-updated` |       |
| `verified`       |       |
| `revoke-pending` |       |
| `revoked`        |       |
| `retired`        |       |
| `blocked`        |       |
| `not-applicable` |       |
| **total**        |       |

## Sign-off

| Role          | Handle | Decision                             | Date |
| ------------- | ------ | ------------------------------------ | ---- |
| Cutover lead  |        | [ ] Ledger complete [ ] Not complete |      |
| Product owner |        | [ ] Accept [ ] Reject                |      |
| Data owner    |        | [ ] Reconciled [ ] Not reconciled    |      |
| Tester        |        | [ ] Subdomain [ ] Clients            |      |

The tester's sign-off covers both the user subdomain and the clients listed in
the ledger. Any row still `blocked` needs an owner and a follow-up ticket
before the handoff report is accepted.
