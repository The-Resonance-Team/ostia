# Wave 7.3 - import, restore and cutover rehearsal report

> Ticket: [#67](https://github.com/The-Resonance-Team/ostia/issues/67) - Wave 7.3: rehearsal of import, restore and cutover.
> Owner: API/data + Platform/release. Date: 2026-12-18.
> Runbook: [03-rehearsal.md](./03-rehearsal.md). Driver: `db/import/scripts/rehearsal.ts`.
> Evidence: `.scratch/wave7-rehearsal/evidence.json` from `bun run rehearse:wave7` (22/22 checks, exit 0).

## Summary

| Item           | Result                                                                                                             |
| -------------- | ------------------------------------------------------------------------------------------------------------------ |
| Snapshot       | 18 units (14 D1 tables, 4 local files), 23 manifest records, 6,783 bytes, `sha256:3407fade...796f`                 |
| Import 1       | `completed` in 807.9 ms; 18 units; 59 ledger records; 0 quarantined                                                |
| Import 2       | `already-completed` in 140.4 ms; every count 0; no row changed                                                     |
| Reconciliation | 36 tables fingerprinted (count + checksum); 0 drift between the two imports                                        |
| Quarantine     | 0 in the clean run; the tamper drill quarantined 1 partition with its reason and checksums                         |
| Restore        | dump 163.2 ms, restore 246.4 ms, verify 27.3 ms; RTO 628.3 ms; 0 drift                                             |
| Single writer  | Old collector stopped before the new started; 8 contenders, 0 extra winners; 1 collector at the end                |
| Key transfer   | Confirmed for the fixture path: 2 of 2 Credentials open under target keyring `v1`; source `hub-secret-document-v2` |
| Discrepancies  | 10 explained below; none unexplained                                                                               |
| PENDING        | Staging bring-up, managed PITR, real keys, the production scheduler lock, real native revokes                      |

## Environment

| Item               | Value                                                                                   |
| ------------------ | --------------------------------------------------------------------------------------- |
| PostgreSQL         | 17.12, `127.0.0.1:5433`, role `ostia`                                                   |
| Bun                | 1.4.5                                                                                   |
| Rehearsal database | `ostia_rehearsal` (plus two drill databases), dropped after the run                     |
| Schema             | `db/migrations` 0001-0009 applied by the deploy migration job                           |
| Source             | Wave 0 hosted-D1 fixture (`hub-control-d1:0001-0007`) and CONTROL_DATA_DIR fixture      |
| Import clock       | pinned to 2026-12-16T12:00:00Z (the fixture date) so expiry decisions are deterministic |
| Fixture keys       | the documented fake values in `db/import/test/support/source.ts`; never real secrets    |

The fixture is intentionally small (6.8 KB of source data). The durations below
measure the mechanics on this substrate, not production latency; the Wave 1.3
spike measured a 217 MB logical restore in 5.713 s as a scale reference.

## Snapshot

Produced by the real Wave 7.1 exporter from the Wave 0 D1 fixture plus the
CONTROL_DATA_DIR fixture. The fixture carries 4 local files; the exporter also
lists 4 known Control files as missing (`control-records.sqlite`,
`credential-checks.key`, `decisions.sqlite`, `observations.sqlite`) because the
committed Wave 0 fixture is a redacted subset - they are absent by design, not
skipped silently.

| Namespace       | Units  | Records | Bytes     | Checksum                                                                  |
| --------------- | ------ | ------- | --------- | ------------------------------------------------------------------------- |
| `access`        | 1      | 2       | 1,118     | `sha256:9ed92a63...97bd9`                                                 |
| `account`       | 2      | 4       | 560       | `sha256:331256ab...06d0`                                                  |
| `audit`         | 3      | 3       | 455       | `sha256:44fa46f6...c7f`                                                   |
| `flow`          | 1      | 2       | 626       | `sha256:004f0f84...0af`                                                   |
| `local-storage` | 4      | 4       | 2,874     | `sha256:d93fe74a...b85`                                                   |
| `quota`         | 5      | 5       | 556       | `sha256:5e9c97df...218`                                                   |
| `routing`       | 2      | 3       | 594       | `sha256:43075746...c0f`                                                   |
| **total**       | **18** | **23**  | **6,783** | `sha256:3407fade5a04de503e8839984d2e2ca739d8d76db1fdae4c1445fafc09e6796f` |

## Import runs

| Run | Status              | kept | mapped | dropped | review | reconnect | quarantined | skipped | Units        | Duration |
| --- | ------------------- | ---- | ------ | ------- | ------ | --------- | ----------- | ------- | ------------ | -------- |
| 1   | `completed`         | 11   | 4      | 1       | 41     | 2         | 0           | 0       | 18 completed | 807.9 ms |
| 2   | `already-completed` | 0    | 0      | 0       | 0      | 0         | 0           | 0       | 0            | 140.4 ms |

The second run reopens the same `import_runs` row (unique per Workspace and
snapshot checksum), finds it completed, and touches nothing - not even the
timestamps of the rows the first run wrote.

## Reconciliation

Method: for each table, `count(*)` plus an MD5 over every row's full text form
sorted by that text (`md5(string_agg(t::text, '|' order by t::text))`), read
inside the Workspace tenant context. The whole fingerprint was taken after
import 1, after import 2 and after the restore. Import 1 versus import 2 and
import 1 versus restore both differ in zero tables.

### Canonical records (non-empty tables, after import 1)

| Table                 | Rows | Checksum                           |
| --------------------- | ---- | ---------------------------------- |
| `workspaces`          | 1    | `153717e42452a74335925a12d3fe05ba` |
| `workspace_domains`   | 1    | `b02d6bdec4f62fb8a648fc0a00278e33` |
| `gateway_keys`        | 1    | `08b6cc7a1158961fa8d4ea4d39fe0818` |
| `audit_events`        | 7    | `54a30ef1332282c871bee60a3b0a0c28` |
| `credentials`         | 2    | `4480f8ecb4a036ac1dc6f236032d8ef4` |
| `control_preferences` | 5    | `1fb2a6d6f3644d102d4a4142c3ac33a6` |
| `account_metadata`    | 1    | `ad1b032807d933e81a754ace6cb53d36` |
| `account_identities`  | 1    | `71aa1225a935cef741ba22a698e73fdb` |
| `import_runs`         | 1    | `c99feff83558d2d2f5222f431c2d9261` |
| `import_ledger`       | 59   | `7d8351ea77d621ab9b988f25d6240717` |
| `import_review_queue` | 43   | `76ecc9cb2e3099edc447565d27c15b67` |
| `import_quarantine`   | 0    | (empty)                            |
| `schema_migrations`   | 9    | `92c736b0c7165b8df42ca3c10b39f78a` |

Every other table is empty. `mcp_oauth_grants`, `flow_keys` and
`cloudflare_r2_keys` are empty by design (no self-grant, native R2 key reviewed).
The checksums cover each row's full text, so they include generated UUIDs and
timestamps: they identify this run and do not reproduce across runs. The
reproducible values are the snapshot content checksum above and the zero drift
between the compared states; the row counts are stable.

### Ledger dispositions

| Disposition | Reason                                            | Count  |
| ----------- | ------------------------------------------------- | ------ |
| kept        | (none)                                            | 10     |
| kept        | `imported retired: cutover reissues gateway keys` | 1      |
| mapped      | (none)                                            | 2      |
| mapped      | `from hub local Credentials document`             | 2      |
| dropped     | `binary-state-not-imported`                       | 1      |
| review      | `legacy-default-account`                          | 39     |
| review      | `quota-limit-unknown`                             | 1      |
| review      | `target-conflict`                                 | 1      |
| reconnect   | `credential-unverifiable`                         | 1      |
| reconnect   | `mcp-authorization-needs-consent`                 | 1      |
| **total**   |                                                   | **59** |

Invariants checked by the driver: ledger total equals the first run's
disposition counts (59), review-queue rows equal review + reconnect (43),
quarantine rows equal quarantined (0), every sealed Credential has one
`credential.import` audit event (2), every sealed Credential opens under the
target keyring (2).

## Quarantine

| Run                                                 | Count | Reason                        | Expected                 | Actual                   |
| --------------------------------------------------- | ----- | ----------------------------- | ------------------------ | ------------------------ |
| Clean rehearsal                                     | 0     | -                             | -                        | -                        |
| Tamper drill (one flipped byte in `d1:credentials`) | 1     | `partition-checksum-mismatch` | `sha256:02f80b24...1aa6` | `sha256:5f9a99c7...30cc` |

The tamper drill re-encrypts the modified bundle and updates the manifest's
bundle checksum, so the snapshot still authenticates: only the partition's own
content checksum can catch it. The importer quarantines that partition, records
the expected and actual checksum without the payload, and imports the other 17
units. This is the QA 7.1 correction working end to end.

## Key transfer

Approach (confirmed): the importer decrypts source values in memory, then
re-seals them with `@ostia/credentials` under the target keyring, with the
authenticated context bound to the target Workspace, Credential address and row
version. No plaintext is stored. When the source key is missing or the
ciphertext does not authenticate, the record becomes a reconnect carrying its
source digest - never a guessed value.

| Evidence                    | Value                                                     |
| --------------------------- | --------------------------------------------------------- |
| Sealed Credentials          | 2                                                         |
| Opened under target keyring | 2                                                         |
| Stored key versions         | `v1` only (the active target version)                     |
| Audit `fromKeyVersion`      | `hub-secret-document-v2`                                  |
| Audit `toKeyVersion`        | `v1`                                                      |
| Reconnect records           | 2 (1 unverifiable hosted Credential, 1 MCP authorization) |

A/B reconnect drill on a patched copy with a real hosted ciphertext:

| Source key | Hosted record disposition               | Sealed Credentials |
| ---------- | --------------------------------------- | ------------------ |
| Wrong      | `reconnect` (`credential-unverifiable`) | 2                  |
| Correct    | `mapped`                                | 3                  |

**Key transfer approach confirmed** for the fixture path. In staging the
operator supplies the real Hub state key and master key from the secret store
for the cutover window; a key that is unavailable after the window degrades to
reconnect, which is safe but requires the user to reconnect each Account.

## Revocation

| Check                    | Result                                                                    |
| ------------------------ | ------------------------------------------------------------------------- |
| Imported gateway keys    | 1, all with `revoked_at` set                                              |
| Active gateway keys      | 0                                                                         |
| MCP OAuth grants created | 0 (authorizations become re-consent items)                                |
| Flow keys created        | 0                                                                         |
| Native R2 keys written   | 0 - the fixture's R2 key has the legacy `default` Account and is reviewed |
| Native R2 token id kept  | n/a here; the mapping stores `pending_token.tokenId` when the key maps    |

The old collector's gateway key is imported retired with its digest, so it can
be audited but cannot authenticate. The native R2 token is the one revocation
that needs the real Provider: it is PENDING staging.

## Restore drill

Full logical restore: dump the rehearsal database, drop and recreate it,
restore, then compare the 36-table fingerprint with the pre-dump one.

| Phase                                 | Measured                |
| ------------------------------------- | ----------------------- |
| Dump (`pg_dump -Fc`)                  | 163.2 ms, 124,991 bytes |
| Recreate the database                 | 354.6 ms                |
| Restore (`pg_restore -j 4`)           | 246.4 ms                |
| Verify (36-table fingerprint)         | 27.3 ms                 |
| Restore + verify                      | 273.7 ms                |
| **RTO (recreate + restore + verify)** | **628.3 ms**            |
| Manifest drift after restore          | none (0 tables changed) |

Scope: this measures the data-restore step on the same host with a 125 KB
database. It does not measure provisioning a new managed instance, DNS or
application start. The Wave 1.3 spike measured 217 MB in 5.713 s; the beta
target is RTO <= 4 h and RPO <= 24 h.

## Cutover and single-writer check

Mechanism: a session advisory lock `ostia:collector:writer`. A collector holds
it while it runs; a second one fails to acquire and must exit without writing.

| Step                                         | Result                                                                    |
| -------------------------------------------- | ------------------------------------------------------------------------- |
| Old collector (Hub) takes the lock           | acquired                                                                  |
| New collector (Ostia) starts while old runs  | refused (`pg_try_advisory_lock` false)                                    |
| Old collector stopped                        | lock released; `collector.legacy` marked `active: false` with `stoppedAt` |
| New collector starts                         | acquired; `collector.current` `active: true`, holder `ostia-scheduler`    |
| 8 contenders while the new collector runs    | 0 winners                                                                 |
| 8 contenders after release                   | exactly 1 winner                                                          |
| Collectors running at the end of the handoff | 1                                                                         |

The order is the acceptance condition: the old collector is stopped (and its
key is retired) before the new one is enabled. The lock is a rehearsal model:
the Ostia worker's scheduler is still a stub, so implementing this lock in the
product is PENDING (see below).

## Measured durations

| Stage                                               | Duration   |
| --------------------------------------------------- | ---------- |
| Fixture materialization                             | 89.3 ms    |
| Snapshot export                                     | 156.3 ms   |
| Database create + migrations                        | 213.2 ms   |
| Import 1                                            | 807.9 ms   |
| Fingerprint after import 1                          | 30.9 ms    |
| Import 2                                            | 140.4 ms   |
| Fingerprint after import 2                          | 29.0 ms    |
| Quarantine drill (create, migrate, import, inspect) | 1,195.9 ms |
| Reconnect drill (two imports)                       | 2,198.2 ms |
| Dump                                                | 163.2 ms   |
| Restore prepare (recreate)                          | 354.6 ms   |
| Restore                                             | 246.4 ms   |
| Restore verify                                      | 27.3 ms    |
| Cutover and contention                              | 167.7 ms   |
| Whole rehearsal (wall clock)                        | ~5.9 s     |

## Discrepancies and explanations

| #   | Observation                                                                               | Explanation                                                                                                                                                                                                                                                       |
| --- | ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | The manifest has 23 records but the ledger has 59.                                        | The manifest counts one record per D1 row and per local file; the importer expands the local Credentials document to one ledger row per field. 19 D1 rows + 3 other local files + 37 Credential fields = 59.                                                      |
| 2   | 2 sealed Credentials, both from the local document.                                       | The public fixture's hosted D1 ciphertext is a redacted placeholder (`v2.fixture.not-a-real-envelope`), so that record reconnects with a digest. The 2 local fields decrypt and re-seal. The A/B drill proves a real hosted ciphertext seals under the right key. |
| 3   | 1 reconnect for `credential-unverifiable`.                                                | Same redacted placeholder as #2; no secret is stored, the review row names the address and digest.                                                                                                                                                                |
| 4   | 1 native R2 access key is reviewed, not imported.                                         | Its source Account is the legacy implicit `default`, which is never auto-mapped. The token id is not lost silently; it waits in the review queue. A real native revoke needs staging.                                                                             |
| 5   | 1 `target-conflict` for `local:routing-pin.json`.                                         | D1 `routing_state` already imported `routing.pin` as `{pin, source, rotation}`; the local file holds a different value for the same preference, so it is queued instead of overwriting.                                                                           |
| 6   | 1 `quota-limit-unknown`.                                                                  | `quota_counts` names Account `fixture-account`; the limit baseline only defines `default`, so no limit is known. Review, never a guess.                                                                                                                           |
| 7   | 1 `mcp-authorization-needs-consent`.                                                      | The snapshot has no token hash to grant; the user must re-consent. No `mcp_oauth_grants` row is created.                                                                                                                                                          |
| 8   | 1 dropped record.                                                                         | The local `access-keys.sqlite` is opaque binary state; it is recorded as `binary-state-not-imported` rather than parsed.                                                                                                                                          |
| 9   | 39 `legacy-default-account` reviews.                                                      | Hub's implicit `default` Account appears in D1 and in the local document; auto-mapping it could merge unrelated Accounts, so every field waits for an operator.                                                                                                   |
| 10  | The restore drill needed `PGOPTIONS=-c app.workspace_id=...` and `--enable-row-security`. | The local role is the table owner under FORCE row-level security, so `pg_dump`/`pg_restore` must run inside the tenant context. Staging uses the managed provider's backup/PITR, where this does not apply. This is an environment detail, not a product finding. |

## PENDING items (need staging)

1. **Staging environment.** Domain, DNS, identity provider, wildcard TLS and a
   managed PostgreSQL instance with PITR - the one-time bring-up recorded in
   the Wave 1 gate. Steps: [03-rehearsal.md](./03-rehearsal.md) staging section.
2. **Managed point-in-time restore.** Restore to a new instance at a target
   timestamp and record the RTO. Needs a paid managed instance and credentials.
3. **Real source keys.** The Hub state key, the Credentials document master
   key and the Ostia KMS keyring from the secret store, available for the
   cutover window.
4. **Scheduler single-writer lock in the product.** The Ostia worker is an
   entry-point stub; the advisory-lock handoff must be implemented in the real
   scheduler before the Wave 9 cutover.
5. **Native revocations.** Cloudflare R2 native tokens and the remaining Hub
   gateway keys must be revoked against the real Provider, with the retry path
   observed.
6. **Identity and host cutover.** Real IdP sessions, hostname and TLS
   verification for the beta Workspace.
7. **Production-scale measurement.** The fixture is 6.8 KB; the staging run
   measures real snapshot, import and restore times.

## Open questions

- Where the scheduler writer lock lives (worker process or the API sampler)
  and who owns it at the Wave 9 handoff.
- Whether reviewed `default` Account records are resolved by reconnect after
  cutover or stay in the queue indefinitely.
- The D1 migrations location for Control state through Wave 7 (tracked in
  issue #1).
