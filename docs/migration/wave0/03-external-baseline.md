# Wave 0.3 — External baseline outside `control/`

Baseline inventory for the Control extraction from Hub to Ostia. Wave 0.1 covers every tracked path under `control/`. This manifest covers what Control depends on outside `control/`: the shared contract package and TypeScript base, the root Bun/Turbo toolchain and deployment entry, CI and quota review, OCI/MySQL/tunnel infrastructure, and MCP client tooling.

## Baseline

| Field              | Value                                                                                                                         |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| Ticket             | The-Resonance-Team/ostia#4 (map #1)                                                                                           |
| Owner              | Platform/release                                                                                                              |
| Written            | 2026-12-16T02:36:35+07:00                                                                                                     |
| Source repository  | xirothedev/hub                                                                                                                |
| Source checkout    | /home/xiro/workspace/hub                                                                                                      |
| Source plan        | docs/specs/provider-first-saas-rewrite.md (Wave 0.3)                                                                          |
| Baseline SHA       | c73fb6313f0037290c0f4356d7d383545aa036d6                                                                                      |
| Baseline date      | 2026-12-16T00:55:23+07:00                                                                                                     |
| Baseline subject   | chore(openbot): back up the global skills and refresh the ai-job-search sync (#204)                                           |
| Baseline command   | `git -C /home/xiro/workspace/hub rev-parse HEAD`                                                                              |
| Companion manifest | `docs/migration/wave0/01-baseline-manifest.md` (659 paths under `control/`)                                                   |
| Working tree       | Hub HEAD equals the baseline. 9 modified tracked files, all under `infra/oracle-cloud`; nothing under `control/` is modified. |

## Columns

| Column      | Meaning                                                                                                                                                                                                    |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| path/link   | Tracked Hub path at the baseline SHA, linked on GitHub at that SHA. A subtree links to its directory.                                                                                                      |
| SHA         | Git object ID of the path at the baseline: a blob for a file, a tree for a directory. Tables show the first 12 hex digits; `git -C /home/xiro/workspace/hub rev-parse c73fb631:<path>` prints the full ID. |
| kind        | `product source`, `Hub infrastructure in use` or `upstream shared asset`.                                                                                                                                  |
| disposition | `port`, `replace`, `archive`, `retire` or `stay`.                                                                                                                                                          |
| owner       | Team area that owns the disposition: API/data, Frontend, Platform, Docs, QA or Product.                                                                                                                    |
| rationale   | Why this kind and disposition, in one or two sentences.                                                                                                                                                    |

### Kind

- **product source**: Control-owned material that moves to Ostia. Only Control uses it, or it exists only to build, deploy or operate Control.
- **Hub infrastructure in use**: Hub-owned shared infrastructure that Control uses but Ostia does not take ownership of. It stays in Hub; Ostia either gets its own equivalent or keeps using it during migration.
- **upstream shared asset**: third-party material pinned at the baseline (GitHub Actions, Terraform providers, container images, catalogs). Neither Hub nor Ostia owns it; both consume it under its own licence.

### Disposition

- **port**: copy into Ostia, adapting paths and package names only.
- **replace**: Ostia implements its own version; do not copy this one.
- **archive**: keep as reference only, with no runtime role in Ostia.
- **retire**: drop with no successor.
- **stay**: remains in Hub. Ostia does not copy it. Used for Hub infrastructure and upstream pins consumed in place.

A subtree row covers every tracked path below it except paths listed separately. A lock file that contains only third-party pins is classified as an upstream shared asset; `bun.lock` is Hub infrastructure because it also defines the Hub workspaces and the dependency catalog.

## Counts

### By kind (42 tracked items)

| Kind                      | Items |
| ------------------------- | ----- |
| Hub infrastructure in use | 32    |
| product source            | 7     |
| upstream shared asset     | 3     |

### By disposition

| Disposition | Items |
| ----------- | ----- |
| stay        | 23    |
| replace     | 9     |
| port        | 8     |
| archive     | 1     |
| retire      | 1     |

### By owner

| Owner    | Items |
| -------- | ----- |
| Platform | 38    |
| API/data | 3     |
| Frontend | 1     |

## Hub working tree at snapshot

At 2026-12-16T02:36+07 the Hub checkout is on the baseline commit with 9 modified tracked files, all under `infra/oracle-cloud` (166 insertions, 38 deletions). `git -C /home/xiro/workspace/hub status --short control/` prints nothing, so nothing under `control/` is modified.

| Path                                          | Diffstat at snapshot                                                |
| --------------------------------------------- | ------------------------------------------------------------------- |
| infra/oracle-cloud/README.md                  | +1/−1                                                               |
| infra/oracle-cloud/platform/budget.tf         | +14/−2: budget 1 → 3 USD, absolute 0.1 USD alert, destroy threshold |
| infra/oracle-cloud/platform/compute.tf        | +1/−1: A1 guard tag `stop` → `destroy`                              |
| infra/oracle-cloud/platform/quotas.tf         | +5/−4: A1 quota 2 OCPU / 12 GB → 4 OCPU / 24 GB                     |
| infra/oracle-cloud/platform/variables.tf      | +2/−2: budget default 1 → 3                                         |
| infra/oracle-cloud/services/guard.tf          | +3/−0: budget-guard wiring                                          |
| infra/oracle-cloud/services/guard/README.md   | +11/−3                                                              |
| infra/oracle-cloud/services/guard/function.py | +129/−21                                                            |
| infra/oracle-cloud/services/outputs.tf        | +0/−4: removes the `nosql_table` output                             |

Wave 0.1 recorded 7 of these paths (all except the two README files). The baseline commit is unchanged, but a release SHA must be taken after these edits settle, as the map already notes.

## Inventory

### 1. Contracts and TypeScript configuration (8 items)

At the baseline the only Hub workspace packages Control imports are `@hub/control-contracts` (116 references across API, UI and MCP) and `@hub/tsconfig` (`control/mcp`, `control/proxy` and `control-contracts` extend `node.json`). No other `@hub/*` package appears in a Control import.

| path/link                                                                                                                                                            | SHA          | kind                      | disposition | owner    | rationale                                                                                                                                 |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ | ------------------------- | ----------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| [packages/control-contracts/src/index.ts](https://github.com/xirothedev/hub/blob/c73fb6313f0037290c0f4356d7d383545aa036d6/packages/control-contracts/src/index.ts)   | 02026376603c | product source            | port        | API/data | Shared Control HTTP contract (types plus Provider/Capability vocabulary) used by API, UI and MCP; 805 lines with no runtime dependencies. |
| [packages/control-contracts/package.json](https://github.com/xirothedev/hub/blob/c73fb6313f0037290c0f4356d7d383545aa036d6/packages/control-contracts/package.json)   | 4fa68a58914e | product source            | port        | API/data | Workspace package manifest; depends only on TypeScript and `@hub/tsconfig`.                                                               |
| [packages/control-contracts/tsconfig.json](https://github.com/xirothedev/hub/blob/c73fb6313f0037290c0f4356d7d383545aa036d6/packages/control-contracts/tsconfig.json) | 40a98e6b1d79 | product source            | port        | API/data | Extends `@hub/tsconfig/node.json`; retarget to Ostia's own base when copied.                                                              |
| [packages/control-contracts/turbo.json](https://github.com/xirothedev/hub/blob/c73fb6313f0037290c0f4356d7d383545aa036d6/packages/control-contracts/turbo.json)       | 388c56cbdce8 | product source            | replace     | Platform | Turbo task tag for CI; Ostia's pipeline replaces it.                                                                                      |
| [packages/tsconfig/node.json](https://github.com/xirothedev/hub/blob/c73fb6313f0037290c0f4356d7d383545aa036d6/packages/tsconfig/node.json)                           | 13f80e932d71 | Hub infrastructure in use | port        | Platform | The only `@hub/tsconfig` file Control extends; seven compiler options that Ostia can copy into its own base.                              |
| [packages/tsconfig/package.json](https://github.com/xirothedev/hub/blob/c73fb6313f0037290c0f4356d7d383545aa036d6/packages/tsconfig/package.json)                     | 05c974469e5e | Hub infrastructure in use | replace     | Platform | Exists to resolve `node.json` through package exports; Ostia can use a local base file instead.                                           |
| [packages/tsconfig/vite.json](https://github.com/xirothedev/hub/blob/c73fb6313f0037290c0f4356d7d383545aa036d6/packages/tsconfig/vite.json)                           | a930508d546c | Hub infrastructure in use | stay        | Platform | Checked; not referenced by Control at baseline. Remains Hub-only.                                                                         |
| [packages/tsconfig/worker.json](https://github.com/xirothedev/hub/blob/c73fb6313f0037290c0f4356d7d383545aa036d6/packages/tsconfig/worker.json)                       | bf222f076bb7 | Hub infrastructure in use | stay        | Platform | Checked; not referenced by Control at baseline. Remains Hub-only.                                                                         |

### 2. Root toolchain and deployment entry (9 items)

Control is one workspace group in a single root Bun workspace. It shares one lockfile and catalog, the root Turbo graph, the root lint and format baseline, the root git ignore and hook, and the Vercel project configuration at the repository root.

| path/link                                                                                                              | SHA          | kind                      | disposition | owner    | rationale                                                                                                                                                                   |
| ---------------------------------------------------------------------------------------------------------------------- | ------------ | ------------------------- | ----------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [bun.lock](https://github.com/xirothedev/hub/blob/c73fb6313f0037290c0f4356d7d383545aa036d6/bun.lock)                   | 8918d016d53a | Hub infrastructure in use | replace     | Platform | Single Hub workspace lockfile (2,899 lines) carrying the Control packages and the root catalog; Ostia pins its own toolchain and one lockfile in Wave 1.1.                  |
| [package.json](https://github.com/xirothedev/hub/blob/c73fb6313f0037290c0f4356d7d383545aa036d6/package.json)           | dc983809eb66 | Hub infrastructure in use | replace     | Platform | Root workspace, catalog and scripts. Carry the Control scripts: `check:access-flows` and the `control/api test:tear` line in `test:experimental`.                           |
| [turbo.json](https://github.com/xirothedev/hub/blob/c73fb6313f0037290c0f4356d7d383545aa036d6/turbo.json)               | 29fccf1aed20 | Hub infrastructure in use | replace     | Platform | Root task graph (build/check/test/lint/deploy); recreate the Control-relevant tasks in Ostia's pipeline.                                                                    |
| [.oxlintrc.json](https://github.com/xirothedev/hub/blob/c73fb6313f0037290c0f4356d7d383545aa036d6/.oxlintrc.json)       | ca670a029e62 | Hub infrastructure in use | port        | Frontend | Root lint baseline that `control/ui` extends; Ostia needs the same baseline plus Control overrides.                                                                         |
| [.oxfmtrc.json](https://github.com/xirothedev/hub/blob/c73fb6313f0037290c0f4356d7d383545aa036d6/.oxfmtrc.json)         | 57ad4258837b | Hub infrastructure in use | port        | Platform | Formatter baseline used by `bun fmt` in every Control package.                                                                                                              |
| [.husky/pre-commit](https://github.com/xirothedev/hub/blob/c73fb6313f0037290c0f4356d7d383545aa036d6/.husky/pre-commit) | 43abdfe5e948 | Hub infrastructure in use | retire      | Platform | One-line `bun fmt --staged` hook; Ostia sets up its own hooks in Wave 1.2.                                                                                                  |
| [.gitignore](https://github.com/xirothedev/hub/blob/c73fb6313f0037290c0f4356d7d383545aa036d6/.gitignore)               | 0f4a40b13f71 | Hub infrastructure in use | port        | Platform | Carries two Control-specific entries (`control/ui/test-results/`, `control/ui/playwright-report/`) beside generic build and secret ignores; Ostia needs its own equivalent. |
| [api/control.mjs](https://github.com/xirothedev/hub/blob/c73fb6313f0037290c0f4356d7d383545aa036d6/api/control.mjs)     | 5291f9191d36 | product source            | replace     | Platform | One-line Vercel function entry that re-exports `control/api/dist/vercel.js`; the ingress entry changes with hosting.                                                        |
| [vercel.json](https://github.com/xirothedev/hub/blob/c73fb6313f0037290c0f4356d7d383545aa036d6/vercel.json)             | fd46c935dd4d | product source            | archive     | Platform | Deployment contract (install/build filters, `control/ui/out`, sin1 region, cron, `/api` rewrite, no-store headers); keep as reference for the Wave 1.3 hosting comparison.  |

### 3. CI and quota review (4 items)

Control tasks run on Vercel CI. The GitHub Actions `checks` job excludes `@hub/control-*` unless the `ci-fallback` label is set or the workflow is dispatched with `force_all`; access-flow validation always runs. The self-hosted runner these jobs use is part of the OCI section.

| path/link                                                                                                                                                                | SHA          | kind                      | disposition | owner    | rationale                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------ | ------------------------- | ----------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| [.github/workflows/ci.yml](https://github.com/xirothedev/hub/blob/c73fb6313f0037290c0f4356d7d383545aa036d6/.github/workflows/ci.yml)                                     | 7c32ab7bb60e | Hub infrastructure in use | replace     | Platform | Hub CI on a self-hosted OCI runner; port only the Control-specific steps (access-flow check, Control filter, fallback label) into Ostia CI. |
| [.github/workflows/control-quota-review.yml](https://github.com/xirothedev/hub/blob/c73fb6313f0037290c0f4356d7d383545aa036d6/.github/workflows/control-quota-review.yml) | ccffe047b504 | product source            | port        | Platform | Control-only weekly review of quota sources; runs `control/scripts/review-quota-sources.py` and caches `.quota-review/sources.json`.        |
| [.github/workflows/testing-experimental.yml](https://github.com/xirothedev/hub/blob/c73fb6313f0037290c0f4356d7d383545aa036d6/.github/workflows/testing-experimental.yml) | 58ad888dc0e6 | Hub infrastructure in use | replace     | Platform | Experimental lane shared with payment-gateway; its `control/api test:tear` step is the Control dependency. Ostia owns a new lane.           |
| [.github/workflows/actions.lock](https://github.com/xirothedev/hub/blob/c73fb6313f0037290c0f4356d7d383545aa036d6/.github/workflows/actions.lock)                         | e86ce2d5fd6e | upstream shared asset     | replace     | Platform | Machine-generated pin of checkout, setup-node, setup-bun, paths-filter and cache action commits; Ostia pins its own action set.             |

### 4. Infrastructure: OCI, MySQL, tunnel (11 items)

Hub owns one OCI tenancy. Control uses the MySQL HeatWave data plane through the TCP proxy, the OCI Vault for credential backup, the ONS topic for notification dispatch, and the self-hosted GitHub runner for CI. The Cloudflare tunnel runs on xiroserver. `control-proxy` and `cloudflared-control-proxy` appear in `infra/ARCHITECTURE.md` but have no tracked deployment files.

| path/link                                                                                                                                                                          | SHA          | kind                      | disposition | owner    | rationale                                                                                                                                                                                                                                   |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ | ------------------------- | ----------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [infra/ARCHITECTURE.md](https://github.com/xirothedev/hub/blob/c73fb6313f0037290c0f4356d7d383545aa036d6/infra/ARCHITECTURE.md)                                                     | f671a71acb11 | Hub infrastructure in use | stay        | Platform | Describes the xiroserver/xiro-a1 split and the Control proxy edge; reference for where Control runs today.                                                                                                                                  |
| [infra/oracle-cloud/README.md](https://github.com/xirothedev/hub/blob/c73fb6313f0037290c0f4356d7d383545aa036d6/infra/oracle-cloud/README.md)                                       | 914be689fbef | Hub infrastructure in use | stay        | Platform | Tenancy inventory and cost guards; documents the MySQL, Vault, ONS and VPN resources Control uses.                                                                                                                                          |
| [infra/oracle-cloud/ARCHITECTURE.md](https://github.com/xirothedev/hub/blob/c73fb6313f0037290c0f4356d7d383545aa036d6/infra/oracle-cloud/ARCHITECTURE.md)                           | fa25654e7b31 | Hub infrastructure in use | stay        | Platform | OCI topology diagram; reference only.                                                                                                                                                                                                       |
| [infra/oracle-cloud/platform/](https://github.com/xirothedev/hub/tree/c73fb6313f0037290c0f4356d7d383545aa036d6/infra/oracle-cloud/platform)                                        | 86ec98b95e72 | Hub infrastructure in use | stay        | Platform | 15 tracked paths: VCN, A1 and micro compute, block volume, quotas, budget and ONS topic. The ONS topic is the Control notification target; quotas and compute are shared Hub capacity. The provider lock is listed separately.              |
| [infra/oracle-cloud/platform/.terraform.lock.hcl](https://github.com/xirothedev/hub/blob/c73fb6313f0037290c0f4356d7d383545aa036d6/infra/oracle-cloud/platform/.terraform.lock.hcl) | c6a09e8c8b18 | upstream shared asset     | stay        | Platform | OCI Terraform provider checksum lock; third-party provider pin, identical to the services copy.                                                                                                                                             |
| [infra/oracle-cloud/services/](https://github.com/xirothedev/hub/tree/c73fb6313f0037290c0f4356d7d383545aa036d6/infra/oracle-cloud/services)                                        | f12c2c3307af | Hub infrastructure in use | stay        | Platform | 19 tracked paths: ADB x2, MySQL HeatWave, NoSQL, load balancers, bastion, IPSec VPN, Vault, logging, APM and budget guard. MySQL is the Control proxy data plane and Vault backs credential backup. The provider lock is listed separately. |
| [infra/oracle-cloud/services/.terraform.lock.hcl](https://github.com/xirothedev/hub/blob/c73fb6313f0037290c0f4356d7d383545aa036d6/infra/oracle-cloud/services/.terraform.lock.hcl) | c6a09e8c8b18 | upstream shared asset     | stay        | Platform | Same OCI provider lock as the platform module.                                                                                                                                                                                              |
| [infra/oracle-cloud/center/](https://github.com/xirothedev/hub/tree/c73fb6313f0037290c0f4356d7d383545aa036d6/infra/oracle-cloud/center)                                            | 1e573b6054ba | Hub infrastructure in use | stay        | Platform | 78 tracked paths: xiro-a1 control-plane host, monitoring, OpenBot, backup and restore units. Hosts the self-hosted CI runner.                                                                                                               |
| [infra/oracle-cloud/scripts/](https://github.com/xirothedev/hub/tree/c73fb6313f0037290c0f4356d7d383545aa036d6/infra/oracle-cloud/scripts)                                          | 5de24883534f | Hub infrastructure in use | stay        | Platform | 6 tracked paths: A1 provisioning, capacity watcher, GitHub runner registration and OCI backup.                                                                                                                                              |
| [infra/homelab/cloudflared/](https://github.com/xirothedev/hub/tree/c73fb6313f0037290c0f4356d7d383545aa036d6/infra/homelab/cloudflared)                                            | 20a3daa5caf9 | Hub infrastructure in use | stay        | Platform | 5 tracked paths: Cloudflare tunnel unit, config examples and env template.                                                                                                                                                                  |
| [infra/homelab/stacks/cloudflared/compose.yaml](https://github.com/xirothedev/hub/blob/c73fb6313f0037290c0f4356d7d383545aa036d6/infra/homelab/stacks/cloudflared/compose.yaml)     | 630df91965ae | Hub infrastructure in use | stay        | Platform | Runs the tunnel container on xiroserver and pins the upstream cloudflared image by digest.                                                                                                                                                  |

### 5. Client tooling config (MCP config, scripts) (10 items)

Hub renders MCP client configuration for its agent powers through `adapters/` and installs it with `scripts/install-agent-powers.mjs`, which runs the `scripts/agent-powers/` engine; the build, validation, Kiro mirror and OpenCode rules plugin scripts are listed below. None of this is Control source; it is shared Hub agent tooling. The Control MCP registration itself is user-scoped and untracked (see the next table).

| path/link                                                                                                                                                        | SHA          | kind                      | disposition | owner    | rationale                                                                                                     |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ | ------------------------- | ----------- | -------- | ------------------------------------------------------------------------------------------------------------- |
| [adapters/opencode/](https://github.com/xirothedev/hub/tree/c73fb6313f0037290c0f4356d7d383545aa036d6/adapters/opencode)                                          | 1690232f0d6f | Hub infrastructure in use | stay        | Platform | Renders OpenCode MCP client config (`mcp.servers`) for agent powers; generic Hub tooling, not Control source. |
| [adapters/claude-code/](https://github.com/xirothedev/hub/tree/c73fb6313f0037290c0f4356d7d383545aa036d6/adapters/claude-code)                                    | d91ceea9d2d1 | Hub infrastructure in use | stay        | Platform | Same renderer for Claude Code; generic.                                                                       |
| [adapters/pi/](https://github.com/xirothedev/hub/tree/c73fb6313f0037290c0f4356d7d383545aa036d6/adapters/pi)                                                      | e79423b30ad7 | Hub infrastructure in use | stay        | Platform | Pi MCP bridge; generic.                                                                                       |
| [adapters/codex/](https://github.com/xirothedev/hub/tree/c73fb6313f0037290c0f4356d7d383545aa036d6/adapters/codex)                                                | 974e7d956f8a | Hub infrastructure in use | stay        | Platform | Renders Codex custom-role TOML and per-power MCP profile fragments; generic Hub tooling, not Control source.  |
| [adapters/antigravity/](https://github.com/xirothedev/hub/tree/c73fb6313f0037290c0f4356d7d383545aa036d6/adapters/antigravity)                                    | 2f5ad422e1ec | Hub infrastructure in use | stay        | Platform | Renders Antigravity agent Markdown and MCP profile fragments; generic Hub tooling, not Control source.        |
| [scripts/install-agent-powers.mjs](https://github.com/xirothedev/hub/blob/c73fb6313f0037290c0f4356d7d383545aa036d6/scripts/install-agent-powers.mjs)             | b04fa8084145 | Hub infrastructure in use | stay        | Platform | Installs rendered powers and their MCP config into a client.                                                  |
| [scripts/build-agent-powers.mjs](https://github.com/xirothedev/hub/blob/c73fb6313f0037290c0f4356d7d383545aa036d6/scripts/build-agent-powers.mjs)                 | be99f56b5f11 | Hub infrastructure in use | stay        | Platform | Builds the power bundles.                                                                                     |
| [scripts/validate-agent-powers.mjs](https://github.com/xirothedev/hub/blob/c73fb6313f0037290c0f4356d7d383545aa036d6/scripts/validate-agent-powers.mjs)           | 1004b3cb70c3 | Hub infrastructure in use | stay        | Platform | Validates power definitions and MCP references.                                                               |
| [scripts/update-kiro-powers.mjs](https://github.com/xirothedev/hub/blob/c73fb6313f0037290c0f4356d7d383545aa036d6/scripts/update-kiro-powers.mjs)                 | 8d63f8877cdb | Hub infrastructure in use | stay        | Platform | Mirrors powers into Kiro; not Control-specific.                                                               |
| [scripts/setup-opencode-rules-plugin.sh](https://github.com/xirothedev/hub/blob/c73fb6313f0037290c0f4356d7d383545aa036d6/scripts/setup-opencode-rules-plugin.sh) | d49a0e8fd120 | Hub infrastructure in use | stay        | Platform | Maintains an OpenCode plugin in user config; example of client-config scripting.                              |

## Not in the repository

These are part of the Control baseline but are not tracked Hub paths, so they have no path SHA. Each is documented at the linked file.

| Item                                                                                                                          | Documented at                                                                                                                                                                                                                                                | kind                      | disposition | owner    | Note                                                                                       |
| ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------- | ----------- | -------- | ------------------------------------------------------------------------------------------ |
| Vercel project `hub-control`, custom domain and project secrets                                                               | [control/README.md](https://github.com/xirothedev/hub/blob/c73fb6313f0037290c0f4356d7d383545aa036d6/control/README.md)                                                                                                                                       | Hub infrastructure in use | replace     | Platform | Hosted deployment Control uses today; Ostia hosting is a Wave 1.3 decision.                |
| Cloudflare D1 `hub-control-state` and its state Worker                                                                        | [control/README.md](https://github.com/xirothedev/hub/blob/c73fb6313f0037290c0f4356d7d383545aa036d6/control/README.md)                                                                                                                                       | Hub infrastructure in use | stay        | Platform | Durable Control state; data import is Wave 7.                                              |
| Cloudflare Access OIDC application for remote MCP                                                                             | [control/mcp/README.md](https://github.com/xirothedev/hub/blob/c73fb6313f0037290c0f4356d7d383545aa036d6/control/mcp/README.md)                                                                                                                               | Hub infrastructure in use | replace     | Platform | Remote MCP OAuth; Ostia needs its own application and secrets.                             |
| OCI tenancy credentials, Vault secret, MySQL admin password and Terraform state                                               | [infra/oracle-cloud/README.md](https://github.com/xirothedev/hub/blob/c73fb6313f0037290c0f4356d7d383545aa036d6/infra/oracle-cloud/README.md)                                                                                                                 | Hub infrastructure in use | stay        | Platform | Secrets live outside the repo; shared Hub tenancy until Ostia has its own.                 |
| control-proxy host and `cloudflared-control-proxy` deployment                                                                 | [infra/ARCHITECTURE.md](https://github.com/xirothedev/hub/blob/c73fb6313f0037290c0f4356d7d383545aa036d6/infra/ARCHITECTURE.md)                                                                                                                               | Hub infrastructure in use | replace     | Platform | Named in the diagram only; no tracked unit, compose file or config.                        |
| GitHub Actions secrets and variables (`TURBO_TEAM`, `TURBO_TOKEN`) and deploy credentials (`CRON_SECRET`, Vercel deploy auth) | [.github/workflows/ci.yml](https://github.com/xirothedev/hub/blob/c73fb6313f0037290c0f4356d7d383545aa036d6/.github/workflows/ci.yml), [control/README.md](https://github.com/xirothedev/hub/blob/c73fb6313f0037290c0f4356d7d383545aa036d6/control/README.md) | Hub infrastructure in use | replace     | Platform | CI remote-cache credentials plus the hosted deployment's scheduled-job and deploy secrets. |
| OpenCode MCP client registration for the Control server                                                                       | [control/mcp/README.md](https://github.com/xirothedev/hub/blob/c73fb6313f0037290c0f4356d7d383545aa036d6/control/mcp/README.md)                                                                                                                               | product source            | port        | API/data | User-scoped config, not tracked in Hub; Ostia should ship its own setup.                   |

## Items needing a Wave 1 decision

- **Hosting and ingress.** `vercel.json` and `api/control.mjs` are archived or replaced depending on the Wave 1.3 comparison of Vercel against a managed container bundle. The Vercel project settings and domain follow the same decision.
- **TypeScript base.** Copy `packages/tsconfig/node.json` as-is or author Ostia's own base (only `node.json` is used by Control).
- **Root toolchain.** Keep Bun workspaces plus Turbo, or use Bun workspace scripts only; either way Ostia needs one lockfile.
- **CI shape.** Which Control-specific steps to carry: access-flow validation, the tear lane, the quota review schedule, and the `ci-fallback` habit.
- **Infrastructure ownership.** Whether Ostia keeps using Hub's OCI tenancy (MySQL, Vault, ONS, tunnel) through cutover or provisions its own earlier. The proxy host deployment is untracked and needs an owner.
- **MCP client setup.** Ship an installer or adapter for client MCP config, or document manual registration only.
- **Lint and format baseline.** Port the root oxlint/oxfmt configuration or choose a new one for Ostia.

## Open questions

1. The Hub working tree has 9 modified infra files at snapshot time; Wave 0.1 recorded 7. When do they settle, and which SHA becomes the release baseline?
2. `control-proxy` and `cloudflared-control-proxy` are only named in `infra/ARCHITECTURE.md`. Where is their source of truth, and who owns it?
3. MySQL HeatWave is shared OCI infrastructure. Does Ostia get a separate database, or import Hub data in Wave 7 and decommission the proxy?
4. The ONS topic and Vault are Hub tenancy resources. Does Ostia keep using the same tenancy or get its own at Wave 1 or Wave 8?
5. Control ADRs outside `control/` (`docs/adr/0007`, `0008`, `0010`, `0015`, `0016`, `0018`) are not in this ticket's scope list. Confirm Wave 0.4 owns them.
6. `bun.lock` is one root lockfile. Confirm Ostia keeps a single lockfile as Wave 1.1 assumes.
7. `actions.lock` is generated by `gh actions-lock`. Does Ostia adopt that tool or pin actions another way?
8. Upstream notices: which of the shadcn-admin template, provider marks, OCI provider and cloudflared image must travel with the code? Wave 0.4 owns the licence inventory, but Wave 1.1 needs the answer.

## Reproduce

```sh
# Confirm the Hub checkout is at the baseline SHA
git -C /home/xiro/workspace/hub rev-parse HEAD

# Confirm nothing under control/ is modified in the working tree
git -C /home/xiro/workspace/hub status --short control/

# Print the object ID for one inventoried path
git -C /home/xiro/workspace/hub rev-parse c73fb631:<path>

# List the Control workspace dependencies that live outside control/
git -C /home/xiro/workspace/hub grep -h -o '@hub/[a-z0-9-]*' c73fb631 -- control | sort -u

# Count tracked paths in an inventoried subtree
git -C /home/xiro/workspace/hub ls-tree -r --name-only c73fb631 infra/oracle-cloud/platform | wc -l
```

## Out of scope

- Every tracked path under `control/`; Wave 0.1 owns them.
- Hub-wide licences, notices and asset attribution; Wave 0.4 owns them.
- Fixtures, redacted provider responses and policy YAML comparison; Wave 0.4.
- Hub ADRs that mention Control; they are not a runtime dependency and are deferred to Wave 0.4 (open question 5).
- Generic agent powers, Kiro powers and their upstream skills. They do not reference Control at the baseline.
