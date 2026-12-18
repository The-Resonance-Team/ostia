# db/import - Wave 7.2 hosted-state import

Imports one encrypted snapshot produced by the Wave 7.1 export
(`apps/worker/src/export`) into a target Ostia Workspace in PostgreSQL.
Ticket: [#66](https://github.com/The-Resonance-Team/ostia/issues/66).

The tool is the `@ostia/import` workspace package:

```sh
# from db/import
OSTIA_EXPORT_KEY='<snapshot passphrase>' \
OSTIA_KMS_KEYS='{"v1":"<base64url 32-byte key>"}' OSTIA_KMS_ACTIVE_KEY=v1 \
OSTIA_IMPORT_HUB_STATE_KEY='<base64url key>' \
OSTIA_IMPORT_HUB_MASTER_KEY='<Hub Credentials master key>' \
bun run import -- \
  --export-dir ../../.scratch/wave7-export \
  --workspace beta-workspace \
  --database-url postgres://...
```

A real deployment sources those values from its secret store; the repository
only ever holds the clearly fake fixture values in `test/support`.

## What it verifies before writing

1. The manifest format version, the snapshot TTL and its authenticated binding
   (owner, TTL expiry, content checksum) - a moved, expired or edited snapshot
   fails AES-GCM instead of decrypting.
2. The decrypted bundle against `snapshot.bundle.checksum`.
3. The bundle header against the manifest: the same units in the same order,
   with the same ids, byte lengths, record counts and checksums.
4. Every partition against its own content SHA-256. This is the QA 7.1
   correction: the exporter's checkpoint fingerprint hashes row counts, so an
   in-place update between interruption and resume is invisible there; the
   importer hashes the partition content itself and quarantines a mismatch
   instead of importing half a table.
5. The roll-up of the verified units against `totals.checksum`.

A partition that fails goes to `import_quarantine` (expected/actual checksum,
no payload) and the remaining partitions still import. A snapshot that fails
as a whole writes nothing.

## Mapping rules

Source rows keep their identity; the target is the Wave 2-6 PostgreSQL model
(`db/migrations`). The bookkeeping tables are in
`db/migrations/0009_expand_state_import.sql`.

| Source                                                                                                      | Target                                                       | Disposition                               |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ----------------------------------------- |
| `provider_accounts`                                                                                         | `account_identities` (stable source ID) + `account_metadata` | mapped; `default` reviewed                |
| `credentials`                                                                                               | `credentials` sealed under the target keyring                | mapped; unverifiable -> reconnect         |
| `credentials` (local document)                                                                              | same, one row per field                                      | mapped; legacy shape reviewed             |
| `quota_counts`                                                                                              | `quota_counters`                                             | mapped when a limit is known, else review |
| `quota_observations`                                                                                        | `quota_snapshots`                                            | mapped when limit+used agree, else review |
| `quota_limit_baseline`                                                                                      | `control_preferences` `quota.limit:<subject>`                | kept                                      |
| `quota_window`                                                                                              | `control_preferences` `quota.window`                         | kept                                      |
| `exhausted_quotas`                                                                                          | audit event `quota.exhausted`                                | kept (history)                            |
| `routing_state`                                                                                             | `control_preferences` `routing.pin`                          | kept                                      |
| `routing_decisions`                                                                                         | audit event `routing.decision`                               | kept (history)                            |
| `control_changes`                                                                                           | audit event `control.change.*`                               | kept (history)                            |
| `health_observations`                                                                                       | audit event `health.observation`                             | kept (history)                            |
| `collector_runs`                                                                                            | `control_preferences` `collector.legacy`                     | kept (history)                            |
| `control_records` `mcp-authorizations`                                                                      | review queue, reason `mcp-authorization-needs-consent`       | reconnect                                 |
| `control_records` `key-retirements`, `key-rotations`, `drift`, `credential-checks`, `credential-check-runs` | audit event `control.record.*`                               | kept                                      |
| `control_records` `flow-instances`, `runs`, `allowances`                                                    | review queue                                                 | review                                    |
| `access_keys` gateway                                                                                       | `gateway_keys`, imported **retired** with its digest         | kept                                      |
| `access_keys` R2 native                                                                                     | `cloudflare_r2_keys` metadata + token intent                 | kept                                      |
| local `credentials.json`                                                                                    | per-field Credentials                                        | mapped; `default` reviewed                |
| local `routing-pin.json`                                                                                    | `control_preferences` `routing.pin`                          | kept                                      |
| local `quota-counter.json`                                                                                  | `control_preferences` `quota.counter.legacy`                 | kept                                      |
| local SQLite/key files                                                                                      | none                                                         | dropped (`binary-state-not-imported`)     |

Every source record ends in exactly one ledger row with its disposition, so
"kept" and "dropped" are both recorded; nothing disappears silently.

### No self-grant

- Imported gateway keys keep their digest for audit and revoke but are
  written with `revoked_at` set, so an old bearer token cannot authenticate.
- MCP authorizations become re-consent items; no `mcp_oauth_grants` row is
  created because the snapshot carries no token hash to grant.
- Flow keys are not created from Hub records.
- A Workspace is created only from the operator's explicit flags; no
  membership is invented. `--owner-user-id` names an existing user.

## Identity rules

- `account_identities` binds `(workspace, provider, account label)` to the
  source `external_id`, and the source ID is unique per provider. A source
  ID can therefore never be claimed by two labels.
- The legacy implicit account `default` is never mapped automatically: its
  Account and Credential records go to review.
- A Credential whose `account_id` has no `provider_accounts` row is reviewed
  (`missing-parent-account`) instead of failing the run.
- Local-file Accounts without `__meta.id` keep an existing D1 binding; only a
  new label gets Hub's `label:<name>` synthetic identity.

## Credentials

- Source ciphertext is decrypted in memory only: the hosted D1 field format
  (AES-GCM, Hub's address as AAD) and the local document envelope
  (scrypt + AES-GCM, its own stored KDF parameters).
- A value is re-sealed into the target keyring (`@ostia/credentials`) under
  the Ostia address context, so a ciphertext moved to another Workspace,
  Account, field or version fails authentication.
- Decryption failure, a missing source key or an empty value is a
  `reconnect` - the review queue names the address and the source digest,
  never a ciphertext or a value.
- The ledger keeps the source digest; the `credential.import` audit event
  keeps the source and target key versions. The native R2 token id is kept in
  `cloudflare_r2_keys.pending_token` so a revoke can find it. No token secret
  is stored.

## Review queue format

One row per `(workspace, source_unit, source_key, reason)`:

| Column                      | Meaning                                                                                                                                                                                                       |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `source_unit`, `source_key` | Exactly where the record came from                                                                                                                                                                            |
| `reason`                    | Stable code, e.g. `legacy-default-account`, `missing-parent-account`, `account-identity-conflict`, `credential-unverifiable`, `mcp-authorization-needs-consent`, `quota-limit-unknown`, `unmapped-collection` |
| `candidate`                 | The proposed mapping, redacted: no secret values                                                                                                                                                              |
| `status`                    | `pending` until an operator sets `resolved` or `rejected`                                                                                                                                                     |
| `resolution`                | What the operator decided, as JSON                                                                                                                                                                            |

Nothing in the target is granted from a review row.

## Idempotency and resume

- `import_runs` is unique per `(workspace, snapshot content checksum)`; a
  second run of the same snapshot answers `already-completed`.
- `import_ledger` is the per-record idempotency key inside the same
  transaction as the target write. A retry finds the ledger row and skips; a
  changed record under the same key is quarantined as `source-changed`.
- `import_runs.checkpoint` records completed units, so an interrupted run
  resumes at the next unit; records of the interrupted unit are skipped by
  the ledger.
- Transient PostgreSQL errors (serialization, deadlock, connection loss) are
  retried up to `--max-attempts` (3 by default).

## Tests

```sh
bun test test/import.test.ts                      # snapshot, mapping, quarantine
TEST_DATABASE_URL=postgres://... bun run test:integration  # duplicate, missing parent,
                                                          # partial checkpoint, wrong key, retry
```

The snapshot fixture is produced by the real Wave 7.1 exporter over the Wave 0
D1 and Credentials fixtures, so the reader is tested against the writer rather
than a hand-made file.
