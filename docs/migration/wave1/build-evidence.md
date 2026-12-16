# Wave 1.1 build evidence

Fresh clone outside the Hub checkout, inside this worktree's ignored
`.scratch/` directory. The clone contains only committed files: no Hub
checkout, no shared `node_modules`, no generated artifacts.

| Field                | Value                                     |
| -------------------- | ----------------------------------------- |
| Date                 | 2026-12-16                                |
| Clone source         | this branch (local clone of the worktree) |
| Directory            | `.scratch/fresh-clone` (gitignored)       |
| Bun                  | 1.4.5                                     |
| Node                 | 26.14.0                                   |
| Hub checkout in path | none                                      |

## Commands and results

```sh
git clone /path/to/wave1-01-toolchain .scratch/fresh-clone
cd .scratch/fresh-clone
bun install --frozen-lockfile   # exit 0, 607 packages
bun run check                  # exit 0, 6/6 tasks
bun run build                  # exit 0, 5/5 tasks
bun run test                   # exit 0, 4/4 tasks
```

`bun install --frozen-lockfile` proves the committed `bun.lock` matches every
workspace manifest. The only blocked lifecycle script is `@swc/core`'s
postinstall; the API does not use SWC in this wave (`tsc --noEmit` only).

## Test totals

| Workspace      | Tests  | Files  |
| -------------- | ------ | ------ |
| `@ostia/api`   | 31     | 5      |
| `@ostia/web`   | 34     | 4      |
| `@ostia/proxy` | 14     | 1      |
| `@ostia/mcp`   | 1      | 1      |
| **Total**      | **80** | **11** |

## What each task proves

- `check` (6 tasks): `@ostia/contracts` typechecks; `@ostia/api` typechecks 33
  ported files; `@ostia/web` generates route types, typechecks the whole ported
  UI tree and the new shell; `@ostia/mcp` and `@ostia/proxy` typecheck their
  full ported trees; `@ostia/worker` typechecks the skeleton.
- `build` (5 tasks): the same plus `next build` for `@ostia/web`, which compiles
  and prerenders the app.
- `test` (4 tasks): the wired suites above.

## Not yet wired

The remaining API snapshot files import modules with a `replace` disposition
that the Wave 2 composition root owns (capability adapter, hosted state,
credential adapters, quota counter and module wiring). Their tests and the MCP
stdio smoke test that boots the API wait for that wave. The proxy MySQL
integration test needs Docker and is not part of `bun run test`.
