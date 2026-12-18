# Access-key migration guide (Hub Control to Ostia)

For the cutover from Hub's Control to Ostia: every key a client holds is
reissued, verified and only then revoked. The Flow and key vocabulary is in
`GLOSSARY.md`; the lifecycle rules are ADR 0010-0016 and
`docs/architecture/quota-flows-jobs-audit.md`.

## 0. Inventory before touching anything

Write one row per key in `.scratch/keys.md` (never in the repository) with:

- issuer and type: Hub gateway key, MCP OAuth grant, provider-native key (R2);
- the client that holds it (script, MCP client, SDK) and where it is configured;
- the operation and accounts it grants;
- the expiry and whether the client can be restarted.

Hub keys keep working until you revoke them, so the migration is a
reissue-verify-revoke sequence, not a flag day.

## 1. Flows and scopes

Ostia's Flow catalog is the source of truth for what a key can do
(`config/access-flows/`, checked by `bun run check:access-flows`). Map each old
key to one Flow:

| Old use                        | Ostia Flow                      |
| ------------------------------ | ------------------------------- |
| Web search through the gateway | `search` (Balanced Direct)      |
| Documentation search           | `documentation`                 |
| R2 bucket access               | `r2` (existing or new bucket)   |
| MCP client                     | MCP OAuth grant, not an API key |

A key for an operation that is `disabled` or `retired` in the catalog is not
reissued: fix the client or drop it. `GET /access-keys/issuance` lists what the
deployment currently issues.

## 2. Reissue in Ostia

1. Sign in on the tenant subdomain.
2. `POST /access-keys` with `{ label, expiresAt, flowId | scope }` and an
   `Idempotency-Key` header when the client may retry.
3. The response holds the new token (or the native R2 secret) **once**. Store it
   in the client's secret store, never in the repository or a terminal
   transcript.

For MCP, run the OAuth consent again from the client and approve Read, Write or
Full plus the services and Accounts you need. The old grant keeps working
until it is revoked.

## 3. Verify the new key

Fire the client's real operation with the new key:

- gateway: one search and one documentation call, checking `requestId`;
- R2: `list` on the bucket and one read of a known object;
- MCP: one tool call per granted service.

A 403 means the grant is too narrow (reissue with the right Flow); a 401 means
the token is wrong or the Workspace host does not match.

## 4. Revoke the old key

Only after the new key answered:

- gateway and MCP: revoke in Hub Control (or let the grant expire);
- native provider keys: revoke at the Provider, then confirm the old key is
  rejected;
- record the revocation result next to the inventory row.

Ostia's own revoke is `DELETE /access-keys/:id`; a retired Flow keeps the key
record and retries provider revocation instead of pretending it is gone.

## 5. Rollback

Before the old key is revoked, rollback is switching the client back. After it
is revoked, rollback means issuing a new key from whichever system still has
the grant - so keep the inventory and the old expiry until the new key has
been verified for a full working day.

## Checklist

- [ ] Inventory written outside the repository, one row per key.
- [ ] Every key mapped to a Flow (or retired with a reason).
- [ ] New keys issued and stored by the client.
- [ ] Each client verified on a real operation.
- [ ] Old keys revoked and the revocation confirmed.
- [ ] MCP consent re-granted and old grants revoked.
- [ ] Inventory and evidence attached to the Wave 9 cutover issue.
