# Ostia

Connect cloud providers. Scope access. Track usage.

Ostia is a managed SaaS control plane for Provider credentials, resource
inventory, quotas, access Flows, gateway keys and MCP authorization. Each beta
user gets a Personal Workspace and a subdomain.

**Status: pre-alpha.** The repository was split out of Hub in Wave 1.1 of the
provider-first rewrite. The Control snapshot is imported, the workspace and
toolchain are set up, and the provider-first architecture is built in the
following waves. Do not deploy this tree yet.

## Layout

| Path                  | Purpose                                                       |
| --------------------- | ------------------------------------------------------------- |
| `apps/api`            | NestJS API: Provider modules, shared seams, platform adapters |
| `apps/web`            | Next.js console                                               |
| `apps/mcp`            | MCP server: stdio distribution and remote OAuth ingress       |
| `apps/worker`         | Background collection, reconciliation and cleanup jobs        |
| `apps/proxy`          | TCP proxy process and its status endpoint                     |
| `packages/contracts`  | Shared wire contracts                                         |
| `packages/tsconfig`   | Shared TypeScript bases                                       |
| `config/access-flows` | Flow catalog, policy YAML and their schemas                   |
| `db`                  | Migrations and import tooling (Wave 7)                        |
| `infra`               | Hosting, network and deployment configuration                 |
| `scripts`             | Migration and tooling scripts                                 |
| `docs`                | Architecture, migration records, upstream notices             |

## Getting started

Requirements: [Bun](https://bun.sh) 1.4.5 (the pinned toolchain), Git.

```sh
bun install
bun run check
bun run build
```

A fresh clone needs no Hub checkout: every dependency is declared in the
workspace manifests and resolved from the single `bun.lock`.

Useful scripts:

| Command                      | What it does                                 |
| ---------------------------- | -------------------------------------------- |
| `bun run build`              | Build every workspace                        |
| `bun run check`              | Lint and typecheck every workspace           |
| `bun run test`               | Run the workspace tests that are wired       |
| `bun run check:access-flows` | Validate the Flow catalog against its schema |
| `bun run format`             | Format with `bun fmt`                        |

## Migration

This repository is the target of the Control extraction described in
`docs/specs/provider-first-saas-rewrite.md` in Hub. The pinned Hub baseline is
`c73fb6313f0037290c0f4356d7d383545aa036d6`.

- Wave 0 inventories: `docs/migration/wave0/`
- Wave 1.1 provenance: `docs/migration/wave1/provenance.csv`
- Wave 7.1 export tool: `docs/migration/wave7/01-export.md`
- Import and verify the ported snapshot:

```sh
HUB_DIR=/path/to/hub bun scripts/migration/wave1-import-control.mjs --write
HUB_DIR=/path/to/hub bun scripts/migration/wave1-import-control.mjs --check
```

The import copies only manifest rows with the `port` disposition. `replace`,
`archive` and `retire` rows stay in Hub and are recorded as not moved.

## License

The Ostia product license is not decided yet, so this repository declares no
LICENSE. Upstream notices for ported material are in `NOTICE`; the open gaps
are tracked in `docs/migration/wave0/NOTICE-inventory.md`.
