# db

Database migrations and import tooling for the hosted state.

Wave 1.1 does not port the Hub D1 migrations: the Wave 0.1 manifest marks every
`control/state/migrations/*` and the state test harness as `archive`, and
`control/state/wrangler.json` as `retire`. They stay in Hub as reference only.

The PostgreSQL schema for the managed SaaS starts in Wave 2:
`migrations/0001_workspaces_identity.sql` (Workspaces, host routing, sessions
and principals), `migrations/0002_credential_store.sql` (the
envelope-encrypted Credential store, see
`docs/architecture/workspace-identity.md`),
`migrations/0003_force_tenant_rls.sql` (tenant row-level security also applies
to the table owner) and `migrations/0004_expand_wave2_invariants.sql` (quota
admission and ledger, Flow lifecycle, job leases and the audit pipeline).
`seeds/0001_two_workspaces.sql` holds two clearly fake Workspaces on two
subdomains for integration tests.

Forward migrations are the expand step; `migrations/contract/` holds the later
contract step, applied by hand after the rollback window (see
`migrations/README.md`). The state-import tables in
`migrations/0009_expand_state_import.sql` are kept because applied migrations
are immutable; the importer itself was retired (the Hub held no state). Beta operations
(Wave 8.3) add `migrations/0010_expand_wave8_beta_operations.sql`: beta
invites, abuse limit counters, account export documents and the two-phase
account deletion retention. The redacted source fixtures are in
`fixtures/migration/wave0/`.
