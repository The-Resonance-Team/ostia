# Ostia glossary

Shared product vocabulary used by every context. Language owned by one context
lives in that context's glossary (see `GLOSSARY-MAP.md`). Migration terms live in
`docs/history/`.

## Product

- **Workspace** - the unit that owns connections, grants, quotas and operational
  history. A **Personal Workspace** has one owner during the free beta.
  _Avoid_ "Provider account" when you mean Workspace.
- **Provider** - a platform that offers one or more **Services**.
- **Capability** - a classification group for Services by purpose (for
  example database, compute, monitoring).
- **Account** - a named connection to a Provider inside a Workspace. Several
  Accounts can share one quota scope. The Account ID is stable across renames.
- **Flow** - a versioned, defined procedure. A **Flow instance** is a Flow
  configured for a purpose. A **Run** is one execution with its policy and
  per-step result.
