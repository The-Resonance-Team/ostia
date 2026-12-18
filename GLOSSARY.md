# Ostia glossary

Ostia owns this vocabulary from Wave 1. Hub's Control glossary is preserved at
`docs/hub-control/GLOSSARY.md` for migration reference; where the two differ,
this file wins for new work.

## Product

- **Workspace** - the unit that owns connections, grants, quotas and operational
  history. A **Personal Workspace** has one owner during the free beta.
  _Avoid_ "Provider account" when you mean Workspace.
- **Provider** - a platform that offers one or more **Services**.
- **Capability** - a classification group for Services by purpose (for
  example database, compute, monitoring).
- **Account** - a named connection to a Provider inside a Workspace. Several
  Accounts can share one quota scope. The Account ID is stable across renames.
- **Service connection** - the credential and access state of one Account for
  one Service of the same Provider.
- **Access verification** - evidence that a Provider allowed a credential to
  perform a specific read at a point in time.
- **Provider quota snapshot** - evidence of usage and allowance for one quota
  scope, metric and window at measurement time.
- **Cloudflare Account ID** - the 32-character identity of one Cloudflare
  account. Account overlap and primary selection match on it, never on a
  display name.
- **Primary account** - the operator's chosen Cloudflare account for one
  token. A token that covers several accounts needs one before its routing is
  unambiguous (ADR 0017).
- **Permission rejection** - an explicit 401/403 answer from a provider. An
  **ambiguous answer** (rate limit, timeout, malformed body, upstream fault)
  is not a rejection: it keeps the previous result and asks for a retry.
- **Flow** - a versioned, defined procedure. A **Flow instance** is a Flow
  configured for a purpose. A **Run** is one execution with its policy and
  per-step result.
- **Direct key**, **Balanced Direct key**, **AI Inference key** and **MCP
  authorization** keep the definitions and trust model of Hub's glossary and
  ADR 0016. **Unified Search** stays only in migration notes for old users.

## Migration

- **Baseline** - Hub commit `c73fb6313f0037290c0f4356d7d383545aa036d6`, the
  pinned snapshot every manifest, fixture and import is measured against.
- **Manifest** - the Wave 0.1 inventory of all 659 tracked paths under Hub's
  `control/`, one row per path with kind, entry point, dependency, consumer,
  disposition and owner.
- **Disposition** - what happens to a manifest row:
  - **port** - carried into Ostia, adapting paths and package names only.
  - **replace** - Ostia implements its own version; the Hub file is not copied.
  - **archive** - kept as reference only, with no runtime role in Ostia.
  - **retire** - dropped with no successor.
- **Provenance** - the mapping from every moved path back to its manifest row,
  recorded in `docs/migration/wave1/provenance.csv`.
- **Snapshot** - the ported Control source tree inside the Ostia apps before the
  provider-first modules absorb it.
- **Hub** - the source repository `xirothedev/hub`, read-only during migration.
- **Export manifest** - the versioned record of one Wave 7 snapshot: source
  schema version, per-namespace bytes, counts and checksums, owner, TTL and the
  encrypted snapshot's cipher parameters. Its content checksum is reproducible
  for the same source data; only the fields it lists as randomized differ.
- **Export checkpoint** - the per-unit progress file that lets an interrupted
  export resume without re-exporting completed tables or files. It is bound to
  a source fingerprint and discarded after success.
