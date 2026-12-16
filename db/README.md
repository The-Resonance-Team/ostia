# db

Database migrations and import tooling for the hosted state.

Wave 1.1 does not port the Hub D1 migrations: the Wave 0.1 manifest marks every
`control/state/migrations/*` and the state test harness as `archive`, and
`control/state/wrangler.json` as `retire`. They stay in Hub as reference only.

The PostgreSQL schema for the managed SaaS starts in Wave 2:
`migrations/0001_workspaces_identity.sql` (Workspaces, host routing, sessions
and principals), `migrations/0002_credential_store.sql` (the
envelope-encrypted Credential store, see
`docs/architecture/workspace-identity.md`) and
`migrations/0003_force_tenant_rls.sql` (tenant row-level security also applies
to the table owner). `seeds/0001_two_workspaces.sql`
holds two clearly fake Workspaces on two subdomains for integration tests.

The import from the hosted D1 snapshot and the expand/contract procedure land in
Wave 7. The redacted source fixtures are already in
`fixtures/migration/wave0/hosted-d1/`.
