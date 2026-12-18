# Wave 7.3 - import, restore and cutover rehearsal runbook

> Ticket: [#67](https://github.com/The-Resonance-Team/ostia/issues/67) - Wave 7.3: rehearsal of import, restore and cutover.
> Owner: API/data + Platform/release. Written 2026-12-18.
> Driver: `db/import/scripts/rehearsal.ts`, root script `rehearse:wave7`.
> Measured results: [rehearsal-report.md](./rehearsal-report.md).

This runbook rehearses the Wave 7 migration end to end: export a Hub Control
snapshot, import it twice into an empty Ostia database, reconcile counts and
checksums, account for quarantine, drill a restore, revoke the old keys and hand
the collector role from Hub to Ostia with a single writer.

Two environments are possible:

- **Local rehearsal (runnable today).** PostgreSQL 17 on the local substrate,
  the committed Wave 0 fixtures as the source, fake fixture keys. It measures
  the mechanics and the accounting, not production latency.
- **Staging rehearsal (PENDING).** Real domain, identity provider, TLS, managed
  PostgreSQL with point-in-time restore and real source keys. Staging is not
  provisioned yet; the exact steps are at the end and every unmeasured item is
  listed as PENDING in the report.

## Safety rules

- Never paste a real key, token or passphrase into a command, a file or the
  report. The driver reads keys from the environment; a real deployment sources
  them from its secret store.
- The snapshot is data at rest: keep it in `.scratch/` locally or in the
  secret-managed bucket in staging, never in the repository.
- A rehearsal database is disposable. The driver drops its databases when it
  finishes; pass `--keep-databases` only while debugging, then drop them.
- The Hub checkout and the committed fixtures are read-only inputs.
- Only one collector may write at any moment. Never enable the Ostia scheduler
  while the Hub collector still runs.

## Local rehearsal

### Prerequisites

| Item         | Requirement                                                                         |
| ------------ | ----------------------------------------------------------------------------------- |
| Bun          | 1.4.5 (the repository pin)                                                          |
| Dependencies | `bun install` at the repository root                                                |
| PostgreSQL   | 17 reachable at `127.0.0.1:5433`, role `ostia` with CREATEDB, database `ostia_test` |
| Client tools | `pg_dump` and `pg_restore` matching the server major version                        |

The connection URL defaults to `postgres://ostia:ostia@127.0.0.1:5433/ostia_test`
(the local development role, never a real credential); override it with
`REHEARSAL_ADMIN_URL`. A real deployment takes its password from the secret
store, never from a file in the repository.

### Run it

```sh
bun install
bun run rehearse:wave7
```

The run takes a few seconds and prints one `rehearsal.done` line with the
number of checks, the failures (none on success) and the measured timings. It
exits non-zero when a check fails.

Machine-readable evidence is written to
`.scratch/wave7-rehearsal/evidence.json` (gitignored). The rehearsal databases
are dropped afterwards; `--keep-databases` keeps them for inspection:

```sh
bun run --cwd db/import rehearse -- --keep-databases
```

### What the driver does

| Stage            | Action                                                                                               | What it proves                                                                    |
| ---------------- | ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Fixture          | Materializes the Wave 0 hosted-D1 fixture and CONTROL_DATA_DIR under `.scratch`                      | The source is the committed fixture, not a hand-made file                         |
| Snapshot         | Runs the real Wave 7.1 exporter                                                                      | The export path produces a verifiable manifest and snapshot                       |
| Database         | Recreates `ostia_rehearsal` and runs the deploy migration job (`bun run migrate` in `apps/worker`)   | The import targets the deployed schema                                            |
| Import 1         | Imports the snapshot into the empty database                                                         | Every source record gets a ledger disposition                                     |
| Reconcile        | Fingerprints 36 tables (count + row-text checksum)                                                   | The state is exactly reproducible                                                 |
| Import 2         | Imports the same snapshot again                                                                      | Idempotency: `already-completed`, no count changes                                |
| Key transfer     | Opens every imported Credential under the target keyring                                             | The re-sealed ciphertext is usable, bound to the target Workspace                 |
| Revocation       | Counts gateway keys, MCP grants, Flow keys, native R2 metadata                                       | Nothing is self-granted; imported gateway keys are retired                        |
| Quarantine drill | Corrupts one bundle partition and imports a copy                                                     | A bad partition is quarantined with its reason and checksums, the rest imports    |
| Reconnect drill  | A real hosted ciphertext under a wrong, then the correct, source key                                 | A wrong key becomes reconnect with a digest, never a sealed row                   |
| Restore drill    | `pg_dump -Fc`, destroy the database, `pg_restore -j 4`, re-fingerprint                               | A full logical restore reproduces the state, with measured RTO                    |
| Cutover          | Simulates the old collector holding the writer lock, stops it, starts the new one, then 8 contenders | The old collector is stopped before the new starts and exactly one writer remains |

The rehearsal pins the import clock to 2026-12-16 (the fixture date) so expiry
decisions are deterministic: the fixture gateway key expires on 2026-12-17.

### The single-writer mechanism

The driver models the scheduler handoff with a PostgreSQL session advisory lock
named `ostia:collector:writer` (`db/import/scripts/rehearsal/single-writer.ts`).
A collector holds the lock while it runs; a second one fails
`pg_try_advisory_lock` and must exit without writing. The behaviour is the
same shape the deploy uses for migrations (one advisory lock serializes the
migration job).

The Ostia worker's scheduler is still an entry-point stub, so **the lock is not
yet implemented in the product**: this rehearsal validates the mechanism and the
handoff order, and the implementation is PENDING before the Wave 9 cutover.

### Troubleshooting

| Symptom                                                  | Cause and fix                                                                                                           |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `password authentication failed`                         | Set `PGPASSWORD` or `~/.pgpass` for role `ostia`; never commit it                                                       |
| `role ... is not permitted to create databases`          | The local role needs CREATEDB, or point `REHEARSAL_ADMIN_URL` at a database you own                                     |
| `pg_dump: query would be affected by row-level security` | The rehearsal sets the tenant GUC and uses `--enable-row-security`; a custom role must be allowed to read its Workspace |
| A check fails                                            | Read `.scratch/wave7-rehearsal/evidence.json`: each check records expected and actual                                   |

## Staging rehearsal (PENDING)

Staging needs the one-time bring-up recorded in the Wave 1 gate (domain, DNS,
identity provider, wildcard TLS, managed PostgreSQL with PITR) and real source
keys in the secret store. The steps below are the runbook to execute then; none
of them were run in this rehearsal.

### Preconditions

- Staging is deployed from `main` and its migration job has run.
- The Hub source keys and the Ostia KMS keyring are in the secret store.
- A fresh D1 export and a copy of `CONTROL_DATA_DIR` are available read-only.
- The operator has decided the cutover window and can disable the Hub cron.

### Steps

1. **Freeze the old collector.** Disable Hub's cron entries for
   `/api/sample-quotas` and `/api/sample-credentials`. Record the last
   `collector_runs` timestamps and confirm they stop advancing.
2. **Export.**
   ```sh
   cd apps/worker
   OSTIA_EXPORT_KEY=... bun run export -- \
     --d1 /path/to/control-state.sqlite \
     --local-dir /path/to/control-data \
     --out /path/to/secret-managed/export \
     --owner <workspace-slug> --ttl 24h
   ```
   Record the manifest `totals.checksum` and the snapshot checksum.
3. **Import twice.**
   ```sh
   cd db/import
   OSTIA_EXPORT_KEY=... OSTIA_KMS_KEYS=... OSTIA_KMS_ACTIVE_KEY=... \
   OSTIA_IMPORT_HUB_STATE_KEY=... OSTIA_IMPORT_HUB_MASTER_KEY=... \
   bun run import -- --export-dir /path/to/export --workspace <slug> \
     --database-url "$DATABASE_URL"
   ```
   The second run must answer `already-completed` and change no count.
4. **Reconcile.** Fingerprint every table before and after the second run
   (count plus row-text checksum, tenant-scoped), and compare the ledger
   dispositions with the manifest record count. Any difference is a
   discrepancy that needs an explanation before cutover.
5. **Review queue and quarantine.** Export the review queue and quarantine
   with their reasons. Resolve or explicitly defer each item; quarantine must
   be empty or explained.
6. **Key transfer.** Confirm every sealed Credential opens under the target
   keyring, that the audit trail records the source and target key versions,
   and that every reconnect names a digest (never a secret). Confirm with the
   operator that the source keys are available for the window.
7. **Restore drill.** Take a logical dump, restore it to a new instance (or
   use managed PITR), and verify the same fingerprints. Measure dump, restore
   and verify separately; RTO is restore plus verify.
8. **Revoke the old keys.** Revoke the Hub gateway keys, native R2 tokens and
   MCP authorizations, or confirm they arrive retired. The old collector must
   have nothing that can authenticate after this step.
9. **Handoff.** Start exactly one Ostia scheduler with the writer lock.
   Confirm with `pg_locks` that only one session holds it, and that a second
   scheduler exits without writing.
10. **Record.** Fill the measured values into
    [rehearsal-report.md](./rehearsal-report.md), keep the evidence in the
    secret-managed bucket, and attach the PR description.

### Rollback

Rollback means stopping the Ostia scheduler first and only then re-enabling
the Hub collector. Revoked keys stay revoked: reissue through the normal Flow,
never restore an old token. Do not run both collectors "for a moment" - that is
the double-write the lock exists to prevent.

### Cutover checklist

- [ ] Hub cron disabled and the collector timestamps frozen.
- [ ] One snapshot, checksum recorded, stored in the secret-managed location.
- [ ] First import completed, second import `already-completed`.
- [ ] Reconciliation: counts and checksums match, every discrepancy explained.
- [ ] Review queue triaged, quarantine empty or explained.
- [ ] Key transfer verified, source keys still available for the window.
- [ ] Restore drill verified with a measured RTO.
- [ ] Old gateway keys, R2 tokens and MCP authorizations revoked.
- [ ] Exactly one Ostia scheduler holds the writer lock.
- [ ] Report updated with the staging numbers.
