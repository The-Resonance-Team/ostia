# AGENTS.md - Ostia repository guide

Guidance for agents and humans contributing to Ostia.

## What this repository is

Ostia is the managed-SaaS successor of Hub's Control center. It is a Bun
workspace monorepo. The product name is Ostia; "Portloom" in the source plan is
an old working name and should not appear in new code or docs.

## Workspace layout

- `apps/*` - deployable surfaces: `api`, `web`, `mcp`, `worker`, `proxy`.
- `packages/*` - shared libraries: `contracts`, `tsconfig`.
- `config/access-flows` - Flow catalog and policy YAML, owned by the runtime.
- `db/`, `infra/`, `scripts/`, `docs/` - non-workspace content.

Every workspace package is listed in the root `package.json`; there is exactly
one lockfile (`bun.lock`) and one toolchain pin (`packageManager`). Do not add a
second lockfile or a per-app toolchain pin.

## Commands

| Command                      | Purpose                                                          |
| ---------------------------- | ---------------------------------------------------------------- |
| `bun install`                | Install every workspace                                          |
| `bun run build`              | Build every workspace                                            |
| `bun run check`              | Lint and typecheck every workspace                               |
| `bun run test`               | Run wired tests                                                  |
| `bun run check:access-flows` | Validate the Flow catalog                                        |
| `bun run check:api-scope`    | Verify the API typecheck scope against the replace-owned modules |
| `bun run typecheck`          | Typecheck every workspace and the API scope                      |
| `bun run format`             | Format Ostia-owned files (the script skips the ported snapshot)  |
| `bun run format:check`       | Check formatting of Ostia-owned files                            |

## Working rules

1. **Never commit secrets, credentials or customer data.** This repository is
   public until Wave 10. Test secrets are obviously fake and live in fixtures.
2. **`.scratch/` is ignored.** Put QA screenshots, logs, fresh-clone checks and
   other scratch artifacts there; never commit them.
3. **The Hub checkout is read-only.** Migration scripts read it through
   `git show` at the pinned baseline and write only into this repository.
4. **Respect the Wave 0 dispositions.** Rows marked `retire` or `archive` are
   not ported. `replace` rows are reimplemented here, not copied.
5. **Provenance stays current.** When a path moves, update the Wave 0.1 mapping
   through `scripts/migration/wave1-import-control.mjs` and its check.
6. **Conventional commits, squash merge.** Every change goes through a PR
   against `main` with a conventional title.
7. **Docs are English.** Provider and product vocabulary follows
   `GLOSSARY.md`.

## Ported snapshot

Ported Control files keep their Hub-relative structure inside the app that owns
them (`control/api/` -> `apps/api/`, `control/ui/` -> `apps/web/`, and so on).
Later waves move code into the provider-first module layout. Until then, treat
`docs/history/wave0/01-baseline-manifest.md` as the authoritative inventory of
each path's disposition, owner and target consumer.

Ported files stay byte-identical to the import transform: the import's
`--check` mode fails if a ported file is formatted, edited or moved by hand.
Run `bun run format` only on files Ostia owns, or record a new adaptation in
the import script first.

The Hub Control docs now live by topic (`docs/architecture/runtime.md`,
`docs/architecture/flows.md`, `docs/runbooks/release-readiness.md`,
`docs/runbooks/quota-policy-review.md`) with Hub-internal hostnames, addresses
and deployment domains redacted (see `docs/history/wave1/README.md`); the Ostia
glossary and architecture notes supersede them for new work. Migration history
lives in `docs/history/`.

## Agent skills

### Issue tracker

Issues and specifications live in GitHub Issues on `The-Resonance-Team/ostia`,
managed with the `gh` CLI; pull requests are not a request surface. See
`docs/agents/issue-tracker.md`.

### Domain docs

Multi-context: the root `GLOSSARY-MAP.md` indexes the shared `GLOSSARY.md` and
each context's own glossary under `apps/*` or `packages/*` when needed; ADRs
live in `docs/adr/`. See `docs/agents/domain.md`.
