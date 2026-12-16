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
