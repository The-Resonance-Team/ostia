# Module boundaries

Wave 2.2 establishes the import rules the provider-first layout grows on. They
are enforced by `bun run check:dependencies`
(`scripts/architecture/check-dependencies.mjs`), which runs in the lint lane and
has a self-test (`bun run test:dependencies`) that plants one violation per rule.

| Rule                  | What it means                                                                                                                                    |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `provider-boundary`   | A Provider owns `apps/api/src/providers/<name>/`. Its public entry point is `index.ts`; code outside that Provider imports the entry point only. |
| `job-controller`      | A background job (the worker app, a `jobs/` folder or `*.job.ts`) calls a business interface, never an HTTP controller.                          |
| `platform-foundation` | The platform layer (Workspaces, ingress, auth, Credential store) does not import feature or Provider modules; it may use `shared/` primitives.   |
| `app-boundary`        | One app never imports another app's source; share through a package such as `@ostia/contracts`.                                                  |
| `contracts-entry`     | `@ostia/contracts` is imported from its package entry, never a deep `src/` path.                                                                 |

## Provider composition

`ProvidersModule.forRoot` is the only place a Provider module is imported. A
Provider registers as data in `apps/api/src/providers/registered-providers.ts`
(name, declared Capabilities, mode, supported flag, public modules), and the
directory (`GET /providers`) reads exactly those registrations. Enabling or
disabling a Provider is a composition change - `OSTIA_PROVIDERS` narrows the
list for a QA deployment - never a branch inside a module.

Each directory entry carries a state with a one-line reason: `configured`,
`partial`, `config-only`, `unauthorized`, `unsupported` or `empty`.

## Temporarily disabled Providers

`DISABLED_PROVIDER_NAMES` in `packages/contracts/src/index.ts` lists Providers
that stay in the codebase but are withdrawn from service. Oracle Cloud is
currently on that list: Oracle locked the maintainer tenancy after declining a
request, and the managed-SaaS use is still unresolved. The
[Provider ToS review](../legal/provider-tos-review.md) records the terms,
the lock analysis and the appeal path; the OCI section is the one to read
before re-enabling.

A disabled Provider is filtered out of the composition root
(`apps/api/src/providers/registered-providers.ts`), so it is absent from
`GET /providers` and neither its connection nor its product controllers are
mounted. `OSTIA_PROVIDERS` cannot enable it: naming a disabled Provider is an
error. `activeProviderNames` excludes it, so routing and the background
credential and quota checks skip it, and the web guards
(`apps/web/src/lib/provider-availability.ts`) render the not-found page for
its provider routes and hide its Accounts. Its modules, contract tests, adapter tests and UI
components stay in the repository.

To re-enable Oracle Cloud:

1. Resolve the account situation first: appeal the lock (the review has the
   appeal path) and obtain Oracle's written answer on the managed-SaaS use, or
   record a new maintainer decision that accepts the risk.
2. Remove `'oracle-cloud'` from `DISABLED_PROVIDER_NAMES`. The existing
   registration in `registered-providers.ts`, the active name list and the web
   routes come back from that one change; if the deployment sets
   `OSTIA_PROVIDERS`, add `oracle-cloud` to that allowlist too. Never use the
   allowlist to re-enable a Provider that is still disabled.
3. Add `oracle-cloud.spec.ts` back to `testMatch` in
   `apps/web/playwright.config.ts`.
4. Run the OCI module tests, the OCI contract fixture and the OCI Playwright
   spec.
