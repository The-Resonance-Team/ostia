# Wave 1.1 - Control snapshot provenance

This directory records how the Control snapshot moved from Hub into Ostia for
ticket #7. Every moved path maps to one row of the Wave 0.1 manifest
(`docs/history/wave0/01-baseline-manifest.md`).

| Field         | Value                                                           |
| ------------- | --------------------------------------------------------------- |
| Hub baseline  | `c73fb6313f0037290c0f4356d7d383545aa036d6`                      |
| Manifest rows | 659                                                             |
| Import tool   | `scripts/migration/wave1-import-control.mjs`                    |
| Full table    | `docs/history/wave1/provenance.csv` (one row per manifest path) |

## Dispositions moved and not moved

| Disposition | Rows    | Moved   | Not moved | Why                                                           |
| ----------- | ------- | ------- | --------- | ------------------------------------------------------------- |
| port        | 476     | 476     | 0         | Carried into Ostia.                                           |
| replace     | 129     | 0       | 129       | Ostia implements its own version; the Hub file is not copied. |
| archive     | 49      | 0       | 49        | Reference only, no runtime role in Ostia.                     |
| retire      | 5       | 0       | 5         | Dropped with no successor.                                    |
| **Total**   | **659** | **476** | **183**   |                                                               |

## Destination mapping

| Source                                     | Destination                                                      | Rows moved           |
| ------------------------------------------ | ---------------------------------------------------------------- | -------------------- |
| `control/api/`                             | `apps/api/`                                                      | 207                  |
| `control/ui/`                              | `apps/web/`                                                      | 236                  |
| `control/mcp/`                             | `apps/mcp/`                                                      | 12                   |
| `control/proxy/`                           | `apps/proxy/`                                                    | 8                    |
| `control/docs/access-flows/`               | `config/access-flows/`                                           | 4                    |
| `control/docs/`                            | `docs/architecture/`, `docs/runbooks/`, `docs/history/` by topic | 5                    |
| `control/scripts/`                         | `scripts/hub/`                                                   | 2                    |
| `control/GLOSSARY.md`, `control/README.md` | retired (superseded)                                             | 2                    |
| `control/ui/LICENSE`                       | `docs/legal/shadcn-admin-LICENSE`                                | (in the 236 UI rows) |

Ported files keep their Hub-relative structure inside the app that owns them.
The provider-first module layout is built in Waves 2-5; the snapshot is the
source those waves consume.

## Adaptations applied by the import

Path and package renames (the Wave 0.1 port definition):

- `@hub/control-contracts` -> `@ostia/contracts`
- `@hub/control-api` -> `@ostia/api`, `@hub/control-ui` -> `@ostia/web`,
  `@hub/control-mcp` -> `@ostia/mcp`, `@hub/control-proxy` -> `@ostia/proxy`
- `@hub/tsconfig` -> `@ostia/tsconfig`
- `../../../docs/access-flows/` and `control/docs/access-flows/` ->
  `config/access-flows/` (the policy YAML now lives at the repository root)
- `/etc/control/` -> `/etc/ostia/` for local credential paths

108 of the 476 moved files contain at least one of these renames. The CSV
`transforms` column records which ones.

### Public-repo redaction

The repository is public until Wave 10, so ported documentation must not carry
Hub's reachable infrastructure identities. Documentation rows are redacted
during import; code and its fixtures keep the ported content.

| Item                             | Placeholder         |
| -------------------------------- | ------------------- |
| Machine hostnames                | `hub-host`          |
| Private IPv4 addresses and CIDRs | `<private-address>` |
| Control deployment domains       | `<domain>`          |

The rules are patterns in the import script, not a list of the removed values,
so the script does not reintroduce them. Service, Worker, D1, project and token
names stay: they are configuration vocabulary, not endpoints. Redaction is part
of the import transform, so `--check` verifies it with the rest of the file
content, and the CSV `transforms` column records
`redacted: <kind> -> <placeholder>` per row.

## Reproduce and verify

```sh
# Copy the port rows from the pinned Hub baseline (writes only in this repo)
HUB_DIR=/home/xiro/workspace/hub bun scripts/migration/wave1-import-control.mjs --write

# Verify every port row is present at its destination
HUB_DIR=/home/xiro/workspace/hub bun scripts/migration/wave1-import-control.mjs --check
```

The Hub checkout is read-only: the tool reads files with
`git show <baseline>:<path>`.

## Integration status

| App                   | Snapshot               | Wired in Wave 1.1                                                                                                                                                                                                                                          |
| --------------------- | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/api`            | 207 API files          | 33 files typecheck; the other 174 import modules with a `replace` disposition (directly or through another file) that the Wave 2 composition root owns. `bun run check:api-scope` recomputes that split and fails if the tsconfig scope stops matching it. |
| `apps/web`            | 236 UI files           | Full tree typechecks and `next build` passes with the new shell                                                                                                                                                                                            |
| `apps/mcp`            | 12 files               | Full tree typechecks; remote OAuth test passes                                                                                                                                                                                                             |
| `apps/proxy`          | 8 files                | Full tree typechecks; unit tests pass                                                                                                                                                                                                                      |
| `config/access-flows` | 4 files                | Consumed by `bun run check:access-flows`                                                                                                                                                                                                                   |
| `packages/contracts`  | 1 file (Wave 0.3 item) | Typechecks and is the `@ostia/contracts` workspace                                                                                                                                                                                                         |

## Build evidence

See `docs/history/wave1/build-evidence.md` for the fresh-clone install,
check, build and test output outside the Hub checkout.
