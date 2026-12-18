# Wave 7.2 - identity-preserving import

> Ticket: [#66](https://github.com/The-Resonance-Team/ostia/issues/66) - Wave 7.2: mapping and importer keeping identity.
> Owner: API/data. Written 2026-12-18.
> Tool: `db/import` (`@ostia/import`), CLI `bun run import`.
> Mapping rules, review-queue format and running instructions: [`db/import/README.md`](../../../db/import/README.md).

The import consumes the Wave 7.1 snapshot and writes it into one target
Workspace. It follows the export's namespace inventory, verifies every
partition before mapping it (the QA 7.1 note), and gives every source record
exactly one disposition in `import_ledger`: kept, mapped, dropped, review or
reconnect.

## What the wave delivers

- `db/import`: the importer, its CLI and its tests.
- `db/migrations/0009_expand_state_import.sql`: `import_runs`,
  `import_ledger`, `import_review_queue`, `import_quarantine` and
  `account_identities`, all Workspace-scoped with forced row-level security.
- `packages/credentials`: the Credential envelope and keyring moved out of
  `apps/api` so the importer seals values with the same format the API reads;
  `apps/api/src/platform/credentials` keeps re-export shims for existing
  imports.

## Identity and access

- A source Account ID stays bound to its Account label in
  `account_identities`; a label collision or a Credential without its parent
  Account is reviewed, never guessed.
- The legacy implicit `default` Account goes to the review queue.
- A Credential is decrypted at the source and re-sealed under the target
  keyring only when the operator supplies the source key; otherwise (or when it
  does not authenticate) it becomes a reconnect with its digest.
- Native token metadata is kept per issuer for a later revoke; no token secret
  is stored.
- Nothing is self-granted: gateway keys arrive retired, MCP authorizations
  become re-consent, and no Flow key or MCP grant is created from the snapshot.

## Evidence

- `bun test test/import.test.ts`: 12 tests over snapshot verification,
  quarantine, wrong key, rejected-snapshot cleanup and mapping.
- `TEST_DATABASE_URL=... bun run test:integration`: 11 tests over a throwaway
  PostgreSQL database - duplicate import, missing parent, legacy default,
  wrong source key, partial checkpoint, retry, tampered partition, reconnect
  policy, an undecryptable Credentials document, an Account identity collision
  and wrong snapshot key.
- Fixture import: 59 ledger records, 43 review entries, 2 sealed Credentials,
  1 Account identity, 7 audit events, 0 quarantined partitions; the second run
  is `already-completed` and changes no count.

## Out of scope

Restore and cutover rehearsal (revocation, stopping the old collector,
scheduler handoff) is Wave 7.3: [03-rehearsal.md](./03-rehearsal.md) and
[rehearsal-report.md](./rehearsal-report.md).
