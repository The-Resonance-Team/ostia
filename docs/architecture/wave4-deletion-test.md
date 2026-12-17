# Wave 4.3 deletion test: shared primitives

Wave 4.3 applies the deletion test from the extraction plan after Cloudflare,
Oracle Cloud, Upstash, Firecrawl, Context7 and Resend have run through the
provider-first layout. For each primitive: delete it in thought, and keep it
only when the callers still choose behaviour through one operation interface
and the real graph is tested.

A primitive is **KEEP** only with at least two real callers and a test suite.
A primitive with one caller is **REMOVE**: the behaviour stays, the extra
abstraction does not. Provider-specific behaviour lives in the Provider's own
query, view or command, never in a shared module.

## Verdicts

| Primitive              | Verdict | Evidence                                                                                                      |
| ---------------------- | ------- | ------------------------------------------------------------------------------------------------------------- |
| Inventory summary      | KEEP    | `ProviderInventoryEntry` + `ProviderRegistry`; directory, detail, integration tests                           |
| Inventory summary (UI) | REMOVE  | `ProviderSummary` had one caller and no test; inlined into the directory page                                 |
| Table primitives       | KEEP    | `DataTable` has 8 screens and a sorting test; `ui/table` underpins it                                         |
| Cursor convention      | REMOVE  | No shared cursor code: Cloudflare, OCI and Upstash each page their own way                                    |
| Quota admission        | KEEP    | `QuotaAdmission` is the one admission path; no HTTP consumer yet (open item); contract + 2 integration suites |
| Quota collector port   | KEEP    | `ProviderCollector` has 4 provider implementations and unit tests                                             |
| Gateway                | KEEP    | `FlowPolicy.gateway` resolves every dispatch path; operation-contract tests                                   |
| UI table/filter        | REMOVE  | Service filters and toolbar had one caller; folded into that screen                                           |

## Inventory summary

The API summary is `ProviderInventoryEntry` (`packages/contracts/src/index.ts`),
produced by `ProviderRegistry.inventory()` and judged by `providerStatus`:
`configured`, `partial`, `config-only`, `unauthorized`, `unsupported` or
`empty`, each with a one-line reason.

- Callers: `GET /providers` (`ProvidersController`), the Web directory, the
  Provider detail screen and the Cloudflare workspace all read the same entry.
- Tests: `providers/provider-registry.spec.ts`, `providers/provider-state.spec.ts`,
  `providers/providers.module.spec.ts` and
  `test/integration/provider-directory.integration.spec.ts`.
- Deletion test: without the summary every consumer re-derives state from
  credential facts, and each Provider repeats the same configured/rejected/
  ready judgement. Keeping one judgement for six live Providers has depth.
- **KEEP.**

The Web `ProviderSummary` card (`aria-label="Provider inventory summary"`) had
exactly one caller (`features/connections/providers/index.tsx`) and no test.
Deleting it left the page working, so **REMOVE**: the markup is now a private
function in the page and `summary.tsx` is gone.

## Table primitives

`DataTable` (`apps/web/src/components/data-table/`) is the shared table with
sorting, one-level grouping, expandable row detail, responsive cards and
column visibility on top of `components/ui/table.tsx`.

- Callers (8): connections overview, Provider directory, service directory,
  access-key catalog, access-key list, dashboard services, quotas, analytics
  scope coverage.
- Tests: `data-table/sort-params.test.ts`; the Playwright shell and provider
  specs drive the rendered tables.
- Deletion test: eight screens would each rebuild grouping, sorting,
  expansion and the card breakpoint. **KEEP.**

## Cursor convention

There is no shared cursor implementation to keep:

- Cloudflare: `modules/cloudflare/products/product-paging.ts` encodes a page
  number (`p:`) or the upstream cursor (`c:`); one caller, `product-inventory.ts`.
- Oracle Cloud: `modules/oracle-cloud/products/inventory.ts` merges resources
  and returns its own opaque `next`.
- Upstash: the inventory lists are not paged.

Deleting the "convention" leaves every Provider working, so **REMOVE** as a
shared primitive. The Cloudflare helper stays a Cloudflare implementation
detail; it is not promoted to shared code on one caller.

## Quota admission and pipeline

`QuotaAdmission` (`apps/api/src/platform/quota/quota-admission.ts`) is the one
place that validates evidence, reconciles, reserves under a guarded statement and
writes the decision with its audit event.

- Callers: none in production yet. `PlatformModule` provides and exports it
  (`platform/http/platform.module.ts`); the migration and quota integration
  suites instantiate it directly against PostgreSQL
  (`platform-quota.integration.spec.ts`, `platform-migration.integration.spec.ts`).
- Tests: `platform/quota/quota-contract.spec.ts` plus those integration suites.
- No Provider name appears anywhere under `platform/quota` (checked by grep).
- Deletion test: every Provider would repeat freshness, unit/window and
  reservation checks, and a pinned route could bypass them. **KEEP** as the
  Wave 2.3 platform contract; it is not yet a shared primitive with two real
  callers, because its HTTP consumer is still unrestored.

`ProviderCollector` (`quotas/collectors/allowance.ts`) is the port a Provider
implements to turn upstream evidence into one snapshot. Four real
implementations (Context7, Firecrawl, Resend, Upstash) with
`firecrawl.collector.spec.ts` and `upstash.collector.spec.ts` plus the product
suites. **KEEP.**

`quotas/provider-allowances.ts` is a Hub-ported pipeline in the replace-owned
snapshot (not in the API check scope). It still branches on Context7, Upstash,
Resend and Firecrawl. Moving those branches into Provider modules needs the
Wave 2 composition modules that Ostia has not restored yet; it is recorded as a
follow-up, not claimed here.

## Gateway

`FlowPolicy` (`apps/api/src/flows/flow-policy.ts`) is the Flow catalog and the
gateway lookup: `gateway(path)` returns the one Flow whose endpoint matches,
with its Provider, Capability, service and operation.

- Callers: `FlowPolicy` is injected into the Flow controller and service,
  routing, access keys, MCP access, resource runs and the R2 catalog; `gateway()`
  itself is called by the access ingress and the access-key gateway controller.
- Tests: `modules/gateway-operations.spec.ts` (one balanced grant per
  endpoint, unknown path resolves to nothing, no grant spans another service),
  `modules/resend/products/flow-gate.spec.ts` and
  `test/integration/resend-products.integration.spec.ts`.
- Deletion test: each endpoint would parse the path itself and could dispatch
  to a Provider the Flow does not name. **KEEP.**

## UI table and filter

The service directory's filter state and toolbar had one production caller
(`features/connections/providers/services/index.tsx`) plus `model.test.ts`.
Deleting the separate modules left the screen working, so **REMOVE** as a
standalone primitive: the filter functions now live beside the service model
(still unit-tested through `model.test.ts`) and the toolbar is a private
component of the screen. `filters.ts` and `toolbar.tsx` are gone.

The Provider directory search and filter controls were already inline in
`providers/index.tsx`; there is no second caller, so they stay inline.

## Provider-specific branches removed from shared modules

- `features/connections/providers/` has no Provider-name comparison left
  (grep over `*.ts`/`*.tsx`). The directory, detail, accounts, heading and
  column views are Provider-agnostic.
- The Oracle connection components moved from the shared feature folder to
  `components/oracle-cloud/`; `components/oracle-cloud/index.tsx` is their
  owner.
- The duplicate Cloudflare coverage and service-check modules in the shared
  feature folder were removed. `components/cloudflare/coverage.ts` is the one
  provider-owned copy, with `coverage.test.ts`.
- `AccountCard` takes generic `accountLabel` and `accountDetail` props, so a
  Provider can show its own account name and ID without the card knowing it.
- `accountNames` takes provider-supplied extra account labels; Cloudflare
  passes its discovered accounts.
- The generic Provider detail screen no longer has a Cloudflare-only API
  tokens tab; the Cloudflare workspace owns it, and
  `cloudflareConnectionHref` points at
  `/connections/cloudflare?tab=tokens#cloudflare-connection`, covered by
  `e2e/cloudflare-connection.spec.ts`. The same consolidation moves the
  Cloudflare coverage badge, primary/linked Account grouping and token action
  from the shared directory into the Cloudflare workspace;
  `components/cloudflare/` is now the one owner of those views. The parked
  `e2e/provider-services.spec.ts` still targets the old layout and is re-wired
  with those screens, not kept as evidence.
- `components/provider-screens.tsx` is the web composition root, the counterpart
  of the API's `registered-providers.ts`. It registers the Oracle Cloud connect
  form and Account defaults panel and the Cloudflare discovered Account title;
  the shared workspace and Account detail look a Provider up instead of
  comparing its name.
- The service detail "manage" link keys on the connection's OCI scope and
  topic evidence instead of the Provider name; the inventory direct-key action
  keys on the resource kind; the activity subject match uses the Provider
  label; the notification publish action keys on the capability and evidence.

The composition root `providers/registered-providers.ts` still names each
Provider to import its modules and to honour `OSTIA_PROVIDERS`. That is its
documented job (module boundaries: the composition root is the only place a
Provider module is imported), not a shared-module branch.

## Open items

- `apps/api/src/flows/resource-runs.ts` still branches on Cloudflare and
  Oracle Cloud for account identity and R2 readiness. It is blocked by
  replace-owned composition modules and belongs to the Flow runtime work.
- `apps/api/src/quotas/provider-allowances.ts` as above.
- `QuotaAdmission` has no production caller yet: `PlatformModule` provides it,
  but no controller or Flow injects it. Wire it (or retire it) when the platform
  quota route is restored; its KEEP rests on the platform contract and the two
  integration suites until then.
- `apps/api/src/flows/flows.ts` still carries the Cloudflare R2 Flow commands
  (Account identity and credential lookup). It is replace-owned snapshot code
  like `resource-runs.ts`, and the branches move with the Flow runtime work.
- `CLOUDFLARE_ONLY_QA` remains a deployment switch in `providers/provider.ts`
  and `flows/flow-policy.ts`. It narrows a QA deployment, it does not encode
  Provider behaviour, so it is accepted rather than counted as a branch.
