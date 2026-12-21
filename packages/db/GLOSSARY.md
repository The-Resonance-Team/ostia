# Database glossary

Language of the PostgreSQL schema. Shared terms (**Workspace**) are in the root
[`GLOSSARY.md`](../../GLOSSARY.md).

- **Tenant** - a Workspace seen from the database: every tenant row carries its
  Workspace and is isolated by row-level security.
- **Row-level security (RLS)** - the database rule that limits each query to
  its Workspace's rows. It is forced, so even the table owner is subject to it
  (migration 0003).
- **Expand step** - a forward migration that only adds, so the previous release
  still runs. Lives in `migrations/`.
- **Contract step** - the later migration that removes what the expand step made
  obsolete, applied by hand after the rollback window. Lives in
  `migrations/contract/`.
