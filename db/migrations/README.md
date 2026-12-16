# db/migrations

SQL migrations applied by the migration job (`apps/worker/src/migrate-cli.ts`)
before a release starts.

Naming: `NNNN_short_description.sql`, sorted by file name. The file name is the
migration id and the SHA-256 of the content is recorded when it runs, so never
edit a migration that has been applied: add the next one instead.

The runner creates `schema_migrations` itself and serializes concurrent jobs
with an advisory lock. One transaction wraps each migration, so a failure rolls
back the whole file and stops the deploy.

Wave 1.2 ships the runner and the deploy hook only. The PostgreSQL schema for
the managed SaaS lands in Wave 2; the import from the hosted D1 snapshot lands in
Wave 7 (see `db/README.md`).
