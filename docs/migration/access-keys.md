# Access-key migration guide

How the beta user's Hub Control keys move to Ostia. The state import
([wave7/02-import.md](./wave7/02-import.md)) moves key _metadata_ only: a
bearer secret existed as a hash in Hub and is never recoverable, so every
usable key is reissued in Ostia. Nothing is self-granted.

## What moves and what does not

| Hub credential                        | After import                    | Action at cutover                                                            |
| ------------------------------------- | ------------------------------- | ---------------------------------------------------------------------------- |
| Gateway / unified API keys            | `gateway_keys` row, **retired** | Issue a new gateway key, update clients, revoke the old one                  |
| MCP OAuth authorizations              | Metadata only                   | Re-consent the MCP client in Ostia                                           |
| Provider-native keys (for example R2) | Recorded metadata, no secret    | Reissue through the Provider Flow, then revoke the old token at the Provider |
| Flow instances and Runs               | Imported as history             | Keep for investigation; new work uses the Ostia Flow                         |

The import report is the source of truth for counts (see
[wave7/rehearsal-report.md](./wave7/rehearsal-report.md)); a gateway key that
arrives retired is evidence of the import, not a working credential.

## Before cutover

1. Inventory the Hub keys: which client uses each key, which Provider accounts
   it can reach, and when it was last used. The access log export has the
   answer; do not copy key values anywhere, they are not readable anyway.
2. Map each use to an Ostia Flow in `config/access-flows/catalog.yaml`
   (for example `cloudflare.r2.single-native`,
   `firecrawl.search.balanced-control`,
   `context7.documentation.balanced-control`,
   `resend.email.balanced-control`, `mcp.remote-oauth`).
3. Check the Flow's lifecycle in `config/access-flows/policies.yaml`. A
   disabled Flow issues no new key until it is enabled.

## Cutover

1. **Issue the new key** for the mapped Flow and scope (API Keys -> Create key
   in the console, or the Flow issuance endpoint). The secret is shown once.
2. **Update the client** (script, MCP config or app) with the new endpoint and
   key, and run one read-only request against the Ostia endpoint.
3. **Verify** the client sees the expected Workspace and scope
   (`GET /workspace/principal`), and that the old key no longer reaches the
   new service.
4. **Re-consent MCP** clients at the Ostia MCP endpoint; the old authorization
   is not a grant.
5. **Revoke the Hub key** and any native Provider token only after the new path
   is confirmed. Revocation is per issuer: Ostia can revoke its own records and
   queues native revocation, but the Hub/Provider credential is revoked where
   it was issued.
6. **Record** the old key id, the new key id and the evidence in the cutover
   log. Never record a secret value.

## Rollback

Before a new write: point the client back at Hub and keep the old key until the
Ostia key is revoked. After a write with the new key: reconcile Runs, upstream
effects and grants first; revoking the new key and reusing the old one may
leave state that cannot be reconciled (see the Wave 9 rollback points in the
source plan).

## Key lifecycle rules

- Flow keys are versioned per Workspace and Flow and are never deleted: they
  expire, are revoked or rotate into a successor (`flow_keys`).
- A rotation keeps the previous key valid until its native revocation is
  confirmed; a failed revoke keeps its error and retry time.
- Gateway keys and MCP grants are bearer tokens stored as SHA-256 hashes; a
  lost token is reissued, never recovered.
