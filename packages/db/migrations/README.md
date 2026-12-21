# packages/db/migrations

SQL migrations applied by the migration job (`apps/worker/src/migrate-cli.ts`)
before a release starts.

Naming: `NNNN_short_description.sql`, sorted by file name. The file name is the
migration id and the SHA-256 of the content is recorded when it runs, so never
edit a migration that has been applied: add the next one instead.

The runner creates `schema_migrations` itself and serializes concurrent jobs
with an advisory lock. One transaction wraps each migration, so a failure rolls
back the whole file and stops the deploy.

## Expand/contract

Forward migrations in this directory are the **expand** step: additive,
rollback-safe changes that the previous app version can still run against. The
matching **contract** step lives in `contract/`, is not picked up by the
migration job, and runs in a later release after the new app version is the
only writer and the rollback window has closed. Contract SQL is allowed to
break the old app shape.

`0004_expand_wave2_invariants.sql` (Wave 2.3) expands the schema for quota
admission and the ledger, Flow lifecycle, job leases and the audit pipeline,
and `contract/0005_contract_audit_event_key.sql` is its contract step. The
integration test `apps/api/test/integration/platform-migration.integration.spec.ts`
replays the previous app version's SQL against the expanded schema and then
proves the contract step closes it.
