# Wave 0.4 - Fixtures, policy runtime and license inventory

Migration inventory for the Control extraction. It prepares the comparison data for later waves: redacted fixtures for the hosted D1 state, local Credentials formats, Provider responses and MCP grants; the access-Flow policy YAML compared with the runtime states; ADR candidates; and the license and notice inventory.

| Field             | Value                                                                             |
| ----------------- | --------------------------------------------------------------------------------- |
| Ticket            | The-Resonance-Team/ostia#5 (map #1)                                               |
| Owner             | API/data with the maintainer                                                      |
| Written           | 2026-12-16                                                                        |
| Source repository | xirothedev/hub                                                                    |
| Source checkout   | /home/xiro/workspace/hub (read-only)                                              |
| Baseline SHA      | `c73fb6313f0037290c0f4356d7d383545aa036d6`                                        |
| Source plan       | docs/specs/provider-first-saas-rewrite.md (Wave 0.4)                              |
| Companion waves   | 0.1 manifest (659 paths), 0.2 matrix (175 rows), 0.3 external baseline (42 items) |
| Fixtures          | `fixtures/migration/wave0/` (20 files)                                            |
| Notices           | `docs/migration/wave0/NOTICE-inventory.md`                                        |

## Scope and method

The plan was written against Hub `916c3e3c`; this inventory is pinned to `c73fb631` (Wave 0.1 drift: 8 added, 0 removed, all Oracle Cloud surfaces inside Control). The Hub checkout is read-only: every script here reads from it and writes only into this worktree.

Five artifacts support the ticket:

- `fixtures/migration/wave0/` - 19 JSON fixtures and 1 SQL schema, each with provenance and a redaction note in its README.
- `scripts/migration/wave0-fixtures.mjs` - regenerates the hosted D1 schema and rows and the encrypted Credentials envelope, then verifies every JSON fixture.
- `scripts/migration/wave0-flow-policy.mjs` - resolves the policy YAML the way `FlowPolicy` does, writes `fixtures/migration/wave0/policy/flow-states.json`, and checks for mismatches.
- `scripts/migration/wave0-secret-scan.mjs` - the secret scan quoted below.
- `scripts/migration/wave0-license-inventory.mjs` - the dependency license table behind the NOTICE inventory.

## 1. Fixture catalog

20 files: 19 JSON and 1 SQL.

| Directory             | Files | Shape                                                                                                                                 | Source at baseline                                                                                       |
| --------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `hosted-d1/`          | 2     | Final D1 schema (14 tables and their indexes, re-applied cleanly from the fixture) and one synthetic row set per table                | `control/state/migrations/0001..0007`                                                                    |
| `credentials/`        | 4     | Current and legacy local Credentials files, the AES-256-GCM envelope, and the hosted `{ accounts, fields }` snapshot                  | `control/api/src/credentials/{credential-store,secret-document}.ts`, `hosted-state.ts`                   |
| `provider-responses/` | 10    | Cloudflare D1/R2/KV, Firecrawl credit and search, Context7 teamspaces and usage, Upstash Redis, Supabase projects, OCI Object Storage | `control/api/test/support/fakes/*.ts` and the matching adapters                                          |
| `mcp/`                | 3     | MCP authorization record, consent request, gateway and native R2 access-key records                                                   | `@hub/control-contracts`, `mcp-access.controller.ts`, `access-key-store.ts`, `mcp/src/remote/consent.ts` |
| `policy/`             | 1     | Derived state of all 66 catalog Flows                                                                                                 | `control/docs/access-flows/{catalog,policies}.yaml`                                                      |

### Redaction

- Every invented secret contains the word `fixture`, or is an obviously non-secret placeholder such as `v2.fixture.not-a-real-envelope`.
- IDs are zero-padded UUIDs (`00000000-0000-4000-8000-00000000000a`) or fixed strings (`fixtureproject000000`). OCIDs carry a literal `fixture` segment.
- The hosted D1 rows are authored from the migration shapes; no production row was read. The only opaque fixture is the Credentials envelope, and it is verified by decrypting it with the documented fixture key.
- Provider marks and real customer data are not involved: no fixture contains a real account ID, token, key or email.

### Secret scan

```
Secret scan: 33 files
Rules: private-key, aws-access-key, github-token, slack-token, google-api-key, openai-key, stripe-key, jwt, cloudflare-token, bearer-token, secret-assignment, high-entropy
Encrypted Credentials envelope: verified synthetic (decrypts with the documented fixture key to credentials.plaintext.json)
Findings: 0
```

The scanner is local because no secret scanner is installed on this machine. It checks private-key blocks, AWS/GitHub/Slack/Google/OpenAI/Stripe/JWT/Cloudflare/Bearer token formats, secret-looking assignments, and high-entropy tokens, and it proves the encrypted envelope is synthetic. It exits non-zero on any finding.

### Reproduce

```sh
HUB_DIR=/home/xiro/workspace/hub bun scripts/migration/wave0-fixtures.mjs --write
HUB_DIR=/home/xiro/workspace/hub bun scripts/migration/wave0-fixtures.mjs --check
HUB_DIR=/home/xiro/workspace/hub bun scripts/migration/wave0-flow-policy.mjs
HUB_DIR=/home/xiro/workspace/hub bun scripts/migration/wave0-flow-policy.mjs --check
bun scripts/migration/wave0-secret-scan.mjs
```

## 2. Policy YAML versus runtime

### 2.1 Sources and resolution

- Policy: `control/docs/access-flows/catalog.yaml` (14.9 KB), `policies.yaml` (9.3 KB), `catalog.schema.json` and `policies.schema.json` at the baseline SHA.
- Runtime: `control/api/src/flows/flow-config.ts` validates both YAML files with Ajv and cross-checks the catalog against the Provider registry; `flow-policy.ts` resolves them at construction time.
- Resolution: a Flow takes its explicit entry in `policies.flows`, otherwise `policies.defaults` (disabled). An issuance path takes its explicit entry, otherwise the parent Flow state, except `new-*` paths which fall back to `defaults.paths.provisioning` (disabled). A disabled Flow forces every path disabled. `status()` checks `retired` first and would return `retired` even for an ID no longer in the catalog.
- QA: with `CONTROL_CLOUDFLARE_ONLY_QA=1`, `effectiveState` disables every enabled Flow except `cloudflare.r2.single-native`, and `catalog()` hides the others unless `showFullCatalog` is set.

### 2.2 Counts

| Measure                                                            | Value                                                                                                                                 |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| Providers / services in the catalog                                | 17 / 63                                                                                                                               |
| Flows in the catalog                                               | 66 (64 Provider Flows + 2 other Flows: `mcp.remote-oauth`, `ai.inference`)                                                            |
| Policy revision                                                    | 2                                                                                                                                     |
| Explicit entries in `policies.flows`                               | 6                                                                                                                                     |
| Enabled Flows at runtime                                           | 4 (`cloudflare.r2.single-native`, `firecrawl.search.balanced-control`, `context7.documentation.balanced-control`, `mcp.remote-oauth`) |
| Disabled Flows at runtime                                          | 62                                                                                                                                    |
| Retired Flows at runtime                                           | 0 (`retired: {}`)                                                                                                                     |
| Path entries / provisioning paths                                  | 14 / 7, all `new-*` paths disabled by default                                                                                         |
| Explicit path overrides                                            | 1 (`cloudflare.r2.single-native` `new-bucket`: disabled)                                                                              |
| Rules / profile rules / catalog validation checks / status effects | 22 / 5 / 7 / 3                                                                                                                        |
| QA overrides                                                       | 3 Flows enabled by YAML but disabled under `CONTROL_CLOUDFLARE_ONLY_QA=1`                                                             |

### 2.3 Every Flow has a runtime state

The table is generated by `wave0-flow-policy.mjs --table`. "YAML" is `explicit` when `policies.flows` names the Flow and `default` otherwise. "Matrix" is the Wave 0.2 status set for the Flow's service, shown for the six explicit policy entries.

| Flow                                           | YAML              | Runtime  | Paths                                              | Wave 0.2 matrix                     |
| ---------------------------------------------- | ----------------- | -------- | -------------------------------------------------- | ----------------------------------- |
| ai.inference                                   | explicit:disabled | disabled | -                                                  | -                                   |
| aws.dynamodb.single-native                     | default:disabled  | disabled | -                                                  | -                                   |
| aws.ebs.single-control                         | default:disabled  | disabled | -                                                  | -                                   |
| aws.ec2.single-control                         | default:disabled  | disabled | -                                                  | -                                   |
| aws.lambda.single-native                       | default:disabled  | disabled | -                                                  | -                                   |
| aws.rds.single-native                          | default:disabled  | disabled | -                                                  | -                                   |
| aws.s3.single-native                           | default:disabled  | disabled | -                                                  | -                                   |
| azure.ai-services.single-control               | default:disabled  | disabled | -                                                  | -                                   |
| azure.app-service.single-control               | default:disabled  | disabled | -                                                  | -                                   |
| azure.container-apps.single-control            | default:disabled  | disabled | -                                                  | -                                   |
| azure.functions.single-native                  | default:disabled  | disabled | -                                                  | -                                   |
| azure.openai.single-control                    | default:disabled  | disabled | -                                                  | -                                   |
| azure.virtual-machines.single-control          | default:disabled  | disabled | -                                                  | -                                   |
| cloudflare.d1.single-control                   | default:disabled  | disabled | existing-database=disabled new-database=disabled   | -                                   |
| cloudflare.dns-cdn.single-native               | default:disabled  | disabled | -                                                  | -                                   |
| cloudflare.email-routing.single-control        | default:disabled  | disabled | -                                                  | -                                   |
| cloudflare.queues.single-control               | default:disabled  | disabled | existing-queue=disabled new-queue=disabled         | -                                   |
| cloudflare.r2.single-native                    | explicit:enabled  | enabled  | existing-bucket=enabled new-bucket=disabled        | live read, verify, grant, provision |
| cloudflare.vectorize.single-control            | default:disabled  | disabled | -                                                  | -                                   |
| cloudflare.workers-ai.single-control           | default:disabled  | disabled | -                                                  | -                                   |
| cloudflare.workers-kv.single-control           | default:disabled  | disabled | existing-namespace=disabled new-namespace=disabled | -                                   |
| cloudflare.workers-logs.single-control         | default:disabled  | disabled | -                                                  | -                                   |
| cloudflare.workers.single-control              | default:disabled  | disabled | -                                                  | -                                   |
| context7.documentation.balanced-control        | explicit:enabled  | enabled  | -                                                  | live read, collector                |
| firecrawl.agent.single-control                 | default:disabled  | disabled | -                                                  | -                                   |
| firecrawl.search.balanced-control              | explicit:enabled  | enabled  | -                                                  | live read, collector                |
| github.actions.single-control                  | default:disabled  | disabled | -                                                  | -                                   |
| google-cloud.cloud-functions.single-native     | default:disabled  | disabled | -                                                  | -                                   |
| google-cloud.cloud-logging.single-control      | default:disabled  | disabled | -                                                  | -                                   |
| google-cloud.cloud-monitoring.single-control   | default:disabled  | disabled | -                                                  | -                                   |
| google-cloud.cloud-run.single-native           | default:disabled  | disabled | -                                                  | -                                   |
| google-cloud.cloud-sql.single-native           | default:disabled  | disabled | -                                                  | -                                   |
| google-cloud.cloud-storage.single-native       | default:disabled  | disabled | -                                                  | -                                   |
| google-cloud.cloud-tasks.single-native         | default:disabled  | disabled | -                                                  | -                                   |
| google-cloud.compute-engine.single-control     | default:disabled  | disabled | -                                                  | -                                   |
| google-cloud.firestore.single-control          | default:disabled  | disabled | -                                                  | -                                   |
| google-cloud.persistent-disk.single-control    | default:disabled  | disabled | -                                                  | -                                   |
| google-cloud.pubsub.single-native              | default:disabled  | disabled | -                                                  | -                                   |
| google-cloud.spanner.single-native             | default:disabled  | disabled | -                                                  | -                                   |
| google-cloud.vertex-ai.single-control          | default:disabled  | disabled | -                                                  | -                                   |
| grafana-cloud.stacks.single-native             | default:disabled  | disabled | -                                                  | -                                   |
| mcp.remote-oauth                               | explicit:enabled  | enabled  | -                                                  | -                                   |
| mongodb-atlas.database.single-native           | default:disabled  | disabled | -                                                  | -                                   |
| neon.postgres.single-native                    | default:disabled  | disabled | -                                                  | -                                   |
| oracle-cloud.autonomous-database.single-native | default:disabled  | disabled | -                                                  | -                                   |
| oracle-cloud.block-storage.single-control      | default:disabled  | disabled | -                                                  | -                                   |
| oracle-cloud.compute.single-control            | default:disabled  | disabled | -                                                  | -                                   |
| oracle-cloud.monitoring.single-control         | default:disabled  | disabled | -                                                  | -                                   |
| oracle-cloud.mysql.single-native               | default:disabled  | disabled | -                                                  | -                                   |
| oracle-cloud.network.single-control            | default:disabled  | disabled | -                                                  | -                                   |
| oracle-cloud.nosql.single-control              | default:disabled  | disabled | existing-table=disabled new-table=disabled         | -                                   |
| oracle-cloud.notifications.single-control      | default:disabled  | disabled | -                                                  | -                                   |
| oracle-cloud.object-storage.single-control     | default:disabled  | disabled | existing-bucket=disabled new-bucket=disabled       | -                                   |
| resend.email.balanced-control                  | explicit:disabled | disabled | -                                                  | write, collector                    |
| resend.email.single-native                     | default:disabled  | disabled | -                                                  | -                                   |
| sentry.projects.single-control                 | default:disabled  | disabled | -                                                  | -                                   |
| supabase.edge-functions.single-control         | default:disabled  | disabled | -                                                  | -                                   |
| supabase.postgres.single-native                | default:disabled  | disabled | -                                                  | -                                   |
| supabase.storage.single-control                | default:disabled  | disabled | existing-bucket=disabled new-bucket=disabled       | -                                   |
| turso.database.single-native                   | default:disabled  | disabled | -                                                  | -                                   |
| upstash.qstash.single-control                  | default:disabled  | disabled | -                                                  | -                                   |
| upstash.redis.single-native                    | default:disabled  | disabled | -                                                  | -                                   |
| upstash.vector.single-native                   | default:disabled  | disabled | -                                                  | -                                   |
| vercel.deployments.single-control              | default:disabled  | disabled | -                                                  | -                                   |
| vercel.notifications.single-control            | default:disabled  | disabled | -                                                  | -                                   |
| vercel.observability.single-control            | default:disabled  | disabled | -                                                  | -                                   |

All 66 catalog Flows resolve to a runtime definition. No Flow falls back to "This Flow is no longer available", so the catalog and the Provider/Capability vocabularies agree.

### 2.4 Mismatches and reasons

| ID  | Mismatch                                                                                                                                                                                              | Reason                                                                                                                                    | Disposition                                                                       |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| M1  | `firecrawl.search.balanced-control`, `context7.documentation.balanced-control` and `mcp.remote-oauth` are enabled in YAML but disabled at runtime when `CONTROL_CLOUDFLARE_ONLY_QA=1`.                | The QA override narrows the active Provider set to Cloudflare for local QA. The catalog listing also hides them unless `showFullCatalog`. | Keep as an environment-only override; document it in the Ostia runbook.           |
| M2  | `upstash.qstash.balanced-control` is enabled in `control/ui/e2e/services.fixtures.ts`, but no such Flow exists in the catalog (the catalog has `upstash.qstash.single-control`, disabled by default). | The UI e2e fixture is hand-authored and is not validated against the policy YAML.                                                         | Fix the fixture when porting the UI tests (Wave 5).                               |
| M3  | `supabase.storage.single-control` is enabled in the same UI fixture, but the policy disables it by default.                                                                                           | Same: fixture state is illustrative, not policy.                                                                                          | Fix with M2.                                                                      |
| M4  | The UI fixture gives `cloudflare.r2.single-native` and `cloudflare.d1.single-control` empty `paths`, while the runtime has 2 paths each.                                                              | Same: paths are omitted from the fixture data.                                                                                            | Fix with M2.                                                                      |
| M5  | No Flow is retired at this baseline, so the `retired` branch has no deployed data.                                                                                                                    | `retired: {}`; the behavior is covered only by `control/api/test/flow-policy.e2e-spec.ts`.                                                | Keep the test when porting; decide in Wave 9 whether any Flow retires at cutover. |
| M6  | `resend.email.balanced-control` is disabled even though the matrix records a `write` send and a collector.                                                                                            | The policy reason: independent verified quota pools and equivalent sender grants are required.                                            | Intentional; enable only after quota proof.                                       |
| M7  | `ai.inference` is disabled even though Workers AI has an `infer` adapter.                                                                                                                             | No access-key inference handler and no account-scoped quota collector.                                                                    | Intentional; enable after both exist.                                             |
| M8  | `mcp.remote-oauth` is enabled but has no row in the Wave 0.2 matrix.                                                                                                                                  | The matrix covers Provider operations; MCP is a grant surface, not a Provider service.                                                    | Cross-check against `mcp-access` and `mcp/src/remote` instead.                    |

Normal-mode YAML and runtime agree for all 66 Flows. The only runtime divergences are the QA override (M1) and the hand-authored UI fixture states (M2-M4).

### 2.5 Policy cross-checks

- Policy references: every `policies.flows` ID exists in the catalog (6/6); every path override exists on its Flow (1/1); no retired ID is still in the catalog (0 retired). The script fails on any violation.
- Registry coverage: 17 catalog Providers equal the 17 Provider names in the shared contract and the registry source. Hub's own `compareRegistry` also requires every registered Provider/Capability pair to appear in the catalog.
- Executable bindings: only 3 Flows have a runtime binding (`r2`, `search`, `documentation`), and all 3 are enabled. `mcp.remote-oauth` and `ai.inference` are other Flows, so they need no access-key binding; enabling `ai.inference` would fail `checkBindings`.
- Schemas: the two schemas require `schemaVersion`, profiles, providers and other Flows for the catalog, and `policyRevision`, defaults, flows, retired, statusEffects, profileRules and rules for the policy.
- Limitation: Hub's `check:access-flows` script could not run in this checkout because the Hub dependencies are not linked (`Cannot find package 'ajv'`). The Wave 0.4 script reimplements the resolution with Bun's built-in YAML parser and checks the same structural invariants; running the Hub script remains the final confirmation in an installed checkout.

### 2.6 Wave 0.2 matrix cross-check

| Flow                                      | YAML                           | Matrix statuses                     | Reading                                                                                                                                                |
| ----------------------------------------- | ------------------------------ | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `cloudflare.r2.single-native`             | enabled, `new-bucket` disabled | live read, verify, grant, provision | Existing-bucket verify and native key issuance are implemented and enabled; the provisioning path is implemented but blocked on measured R2 allowance. |
| `firecrawl.search.balanced-control`       | enabled                        | live read, collector                | Search act and credit collector exist; the Flow is the only balanced Search enabled.                                                                   |
| `context7.documentation.balanced-control` | enabled                        | live read, collector                | Documentation search and usage collector exist.                                                                                                        |
| `mcp.remote-oauth`                        | enabled                        | -                                   | Not a Provider operation; see M8.                                                                                                                      |
| `resend.email.balanced-control`           | disabled                       | write, collector                    | Implemented but blocked by policy (M6).                                                                                                                |
| `ai.inference`                            | disabled                       | -                                   | Only Workers AI infer exists; blocked by policy (M7).                                                                                                  |

## 3. ADR candidates

| #   | Topic                                                                                                                                                                                                     | Owner                 | Reason                                                                                                                                                                                                                                                                                                      |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1  | Where the access-Flow policy runtime lives in Ostia (a package under `apps/api` versus shared code).                                                                                                      | API/data + maintainer | The map lists this as not yet specified, but the plan already places the YAML and both schemas at `config/access-flows/`; only the runtime code location is open. It reads 4 policy files at boot and both schemas validate them.                                                                           |
| A2  | Flow lifecycle: keep or drop the QA-only narrowing.                                                                                                                                                       | API/data              | The plan already migrates `enabled/disabled/retired` with path-level activation and requires policy schema/version/coverage checks in CI (Wave 6.3); only the QA narrowing is undecided. 66 Flows resolve from 6 explicit entries, the QA override changes 3 enabled Flows, and retirement has no data yet. |
| A3  | Fixture redaction rules for the migration fixtures.                                                                                                                                                       | QA + API/data         | The plan already puts a secret scan in `security.yml` and the pre-commit hook; the rule set itself is local (no scanner is installed here) and must be owned. 20 fixtures include credential, grant and Provider shapes.                                                                                    |
| A4  | MCP grant and consent ownership, including the bridge token and `mcp-authorizations` records.                                                                                                             | Platform + API/data   | The map lists MCP remote OAuth and TCP proxy ownership as open. Grants live in `control_records` and are revoked through `key-retirements`.                                                                                                                                                                 |
| A5  | Ostia repository license, NOTICE aggregation and the third-party notice pipeline.                                                                                                                         | Product               | Hub is MIT, but Ostia has no LICENSE or NOTICE; 10 direct dependencies are Apache-2.0 and need notice aggregation.                                                                                                                                                                                          |
| A6  | Map each UI asset to its notice: `control/ui/LICENSE` is the shadcn-admin template notice (Sat Naing), while `providers/LICENSE.txt` is thesvg's mark license with CC BY 4.0 and site-license exceptions. | Frontend              | Two MIT notices with different holders cover different assets, and nothing records which asset falls under which (G1, G3).                                                                                                                                                                                  |
| A7  | Provider-mark and trademark policy for the UI.                                                                                                                                                            | Product + Frontend    | 17 Provider SVGs are MIT/CC BY 4.0 icons but remain trademarks of their owners.                                                                                                                                                                                                                             |
| A8  | Credential encryption: keep the scrypt/AES-256-GCM envelope and the hosted-state AAD scheme, or move to KMS in the target.                                                                                | API/data + Platform   | Two encryption paths exist today; the target plan proposes managed KMS. The fixtures capture both formats.                                                                                                                                                                                                  |
| A9  | Hosted D1 to PostgreSQL import mapping and ordering.                                                                                                                                                      | API/data              | 14 tables in the D1 fixture must land in the Wave 7 target database with tenant keys.                                                                                                                                                                                                                       |
| A10 | Fixture payload format for Provider responses (raw body versus a wrapped `{ request, response }` record).                                                                                                 | QA                    | The 10 Provider fixtures are raw bodies; OCI pagination lives in a header, so a wrapper may be needed for contract tests.                                                                                                                                                                                   |

## 4. License inventory

The full table and gap list are in [NOTICE-inventory.md](./NOTICE-inventory.md).

- 93 direct dependency entries across 5 Control workspaces: 88 resolved with a license, 5 unresolved in this checkout.
- Resolved licenses: MIT 75, Apache-2.0 10, ISC 2, MIT OR Apache-2.0 1.
- Assets: dashboard template (MIT, Sat Naing), Provider marks (MIT/CC BY 4.0, thesvg), fonts Inter and Manrope (OFL-1.1), icon sets (MIT/ISC), and Clerk brand logos (trademark, no license recorded).
- Gaps: G0 no Ostia LICENSE/NOTICE; G1 Provider-mark license exceptions not vendored or mapped; G2 no OFL text; G3 Provider marks are trademarks; G4 Clerk logos; G5 no aggregated Apache-2.0 NOTICE; G6 transitive dependencies; G7 five unresolved licenses; G8 unrecorded favicon/avatar provenance.
- Cross-check with Wave 0.3's 42 external items: 32 stay in Hub, 7 are Hub-owned source, 3 are upstream pins consumed in place; none adds a new third-party work to the Ostia tree.

## 5. Open questions

- Does Ostia keep the `CONTROL_CLOUDFLARE_ONLY_QA` narrowing, or replace it with per-Provider test configuration?
- Will any Flow be retired at the Wave 9 cutover? `retired` is empty at baseline, so the revocation path is only test-covered.
- Which Flow IDs does the first release keep enabled? The YAML enables 4 of 66 at revision 2.
- Where does the policy runtime code live, given that the plan fixes the YAML and schemas at `config/access-flows/` (A1)?
- Is the hosted D1 state migrated table by table, or exported as documents into `control_records` first (A9)?
- Which license does Ostia use, and how should the two UI notices (template MIT and Provider-mark exceptions) be recorded (A5, A6)?
- Can Provider marks ship as-is, and is Clerk still the identity provider (A7, G4)?

## References

- The-Resonance-Team/ostia#5, #1 (map), #2 (Wave 0.1), #3 (Wave 0.2), #4 (Wave 0.3)
- Hub baseline `c73fb6313f0037290c0f4356d7d383545aa036d6`
- `fixtures/migration/wave0/README.md`
- `docs/migration/wave0/NOTICE-inventory.md`
