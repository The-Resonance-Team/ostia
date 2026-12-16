# Glossary map

Ostia is a multi-context monorepo. Shared product and migration vocabulary
lives in the root [`GLOSSARY.md`](./GLOSSARY.md). A bounded context adds its
own `GLOSSARY.md` at its package root when its language diverges from the
shared one; those are created lazily as terms get resolved.

Decisions live in [`docs/adr/`](./docs/adr/README.md). The Hub Control glossary
preserved at [`docs/hub-control/GLOSSARY.md`](./docs/hub-control/GLOSSARY.md) is
migration reference only.

## Contexts

| Context              | Glossary                                     | Language it owns                                                   |
| -------------------- | -------------------------------------------- | ------------------------------------------------------------------ |
| Repository-wide      | [`GLOSSARY.md`](./GLOSSARY.md)               | Product and migration terms shared by every context                |
| `apps/api`           | `apps/api/GLOSSARY.md` when needed           | NestJS API, provider adapters, Credentials, quotas, routing, Flows |
| `apps/web`           | `apps/web/GLOSSARY.md` when needed           | Next.js dashboard and operator UI                                  |
| `apps/mcp`           | `apps/mcp/GLOSSARY.md` when needed           | Remote MCP server, OAuth consent and grants                        |
| `apps/worker`        | `apps/worker/GLOSSARY.md` when needed        | Background jobs, collectors and reconciliation                     |
| `apps/proxy`         | `apps/proxy/GLOSSARY.md` when needed         | MySQL TCP proxy and its status surface                             |
| `packages/contracts` | `packages/contracts/GLOSSARY.md` when needed | Shared wire contracts and schemas                                  |
| `packages/tsconfig`  | none                                         | Shared TypeScript configuration; no domain language                |

## Conventions

- Define a term in the glossary of the context that owns the concept;
  cross-context terms belong in the root glossary.
- One or two sentences: what the concept is. Bold other glossary terms and
  list rejected synonyms under `_Avoid_`.
- Keep implementation detail and decisions out of the glossary; record those
  in the owning context's design doc or an ADR.
