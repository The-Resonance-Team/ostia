# The dashboard shell

Wave 2.2 composes the Hub dashboard on top of the Ostia Workspace. The feature
screens under `apps/web/src/features/` are the ported Hub components,
unchanged; the shell around them is Ostia's own.

## Workspace scope

The web app is served on the tenant host (`<slug>.<base domain>`, ADR 0022).
The root layout resolves the host once and provides it through
`WorkspaceProvider`:

- `workspaceFromHost(host, baseDomain)` accepts exactly one DNS label under
  the base domain and returns `null` for the apex, a foreign host or a
  multi-label name.
- `workspaceQueryKeys(workspace)` prefixes **every** query key with the
  Workspace slug (or `local` when the host is not a tenant), so one browser
  visiting two Workspaces never shares a cache entry.
- The shell marks the content inset with `data-workspace` for tests and
  debugging.

## URL contract

`apps/web/src/lib/routes.ts` names every route and query parameter.
`routes.test.ts` proves it agrees with the ported links
(`control-links.ts`, `access-key-links.ts`) so the shell and the feature code
cannot drift. Tabs and filters live in the query string, which is what makes a
deep link keep its scope.

## Transport and error contract

`apps/web/src/lib/api-transport.ts` classifies every API failure into one
`ApiFailure` shape (`offline`, `unauthorized`, `forbidden`, `not-found`,
`validation`, `unavailable`, `server`, `unknown`) with a status, a message and
whether a retry can help. Feature screens keep rendering with their own
`ApiLoadingState` / `ApiErrorState` / `EmptyState` primitives; the shell adds
the route-level `error.tsx` and `not-found.tsx` boundaries.

## States

| State   | Where it shows                                                                                                                   |
| ------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Loading | The feature's `ApiLoadingState` skeleton (`aria-busy`), plus route Suspense.                                                     |
| Empty   | The feature's `EmptyState` with the reason and next step.                                                                        |
| Partial | `useApiResource` keeps the last good value while one source fails; the screen marks it stale and keeps the other sources usable. |
| Error   | `ApiErrorState` with the API message and a retry; a route crash reaches `error.tsx`.                                             |

## Deferred to 2.3

- Moving the feature screens onto the TanStack Query client: the keys are
  defined and scoped now, the cache wiring follows with the quota and Flow
  lifecycle work.
- Provider-backed screens: the Hub features render, but their adapters arrive
  in Waves 3-5.
