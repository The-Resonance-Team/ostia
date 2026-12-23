# history

The migration record: how Control left Hub and became Ostia. Kept for
provenance, not as current guidance. For how the system works now, start at
[`docs/README.md`](../README.md).

## What happened, by wave

| Wave | What it settled                                                                                                                                                             | Where it is recorded                                                                                                                                              |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0    | A pinned Hub baseline: every `control/` path classified (`port`, `replace`, `archive`, `retire`), the Provider matrix, the external baseline, fixtures, policy and licenses | [`wave0/`](./wave0/)                                                                                                                                              |
| 1    | The ported Control snapshot moved into the Ostia apps, with a provenance row per path; hosting, state and region spikes (ADRs 0019-0022); the Bun 1.5 benchmark             | [`wave1/`](./wave1/), [`adr/`](../adr/)                                                                                                                           |
| 2    | Workspace identity, the Credential store, quota admission, jobs and audit (migrations 0001-0004)                                                                            | Current docs in [`architecture/`](../architecture/)                                                                                                               |
| 3-6  | Provider modules and web screens, wired wave by wave (Cloudflare, Oracle Cloud, Upstash, Firecrawl, Context7, Resend, and the rest)                                         | Current docs in [`architecture/`](../architecture/), the Provider conformance matrix in [`runbooks/provider-conformance.md`](../runbooks/provider-conformance.md) |
| 4    | The deletion test after the first six Provider modules: which shared primitives earned their place                                                                          | [`shared-primitives-deletion-test.md`](./shared-primitives-deletion-test.md)                                                                                      |
| 7    | A hosted-state export and import. **Retired**: the Hub held no state, so the importer, the exporter and their docs were removed                                             | No document remains; migration `0009` still carries the import bookkeeping tables                                                                                 |
| 8    | The free beta: invites, abuse limits, account export and deletion                                                                                                           | [`releases/beta-operations.md`](../releases/beta-operations.md)                                                                                                   |
| 9    | Launch for one beta tester. Rewritten as a **fresh launch** once it was clear there were no keys or state to move                                                           | [`runbooks/cutover.md`](../runbooks/cutover.md); the old key design is in [`access-keys.md`](./access-keys.md)                                                    |
| 10   | A plan to retire the Hub-side Control resources; not executed                                                                                                               | [`wave10/legacy-shutdown-plan.md`](./wave10/legacy-shutdown-plan.md)                                                                                              |

## Files that still govern something

- [`wave0/01-baseline-manifest.md`](./wave0/01-baseline-manifest.md) is the
  authoritative inventory of each ported path's disposition, owner and target
  consumer (see `AGENTS.md`).
- [`wave1/provenance.csv`](./wave1/provenance.csv) is what
  `scripts/migration/wave1-import-control.mjs` reads and writes.
- [`hub-analytics-center.md`](./hub-analytics-center.md) is the retired Hub
  analytics design, superseded by
  [`architecture/analytics.md`](../architecture/analytics.md).
