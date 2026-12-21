# Provider conformance matrix

`bun run check:providers` runs the evidence the repository holds for every
enabled Provider and prints one row each. It uses fake Provider servers and
fixtures only: no network, no real credentials.

| Column     | Meaning                                                                        |
| ---------- | ------------------------------------------------------------------------------ |
| `contract` | The Provider's contract spec in `apps/api/test/contract/` against a fake       |
| `module`   | Every spec under `apps/api/src/modules/<provider>/` (eligibility, replay, ...) |
| `live`     | Always `unverified`: only a real Account proves a Provider works               |

A Provider with no spec is `unverified`, never green. The command exits 1 only
when a spec that exists fails. Disabled Providers (`DISABLED_PROVIDER_NAMES`)
are skipped. Options: `--json`, `--provider <name>`.

## Known gaps

- `aws`, `google-cloud` and `azure` have module specs but no contract spec.
- Routing and failover are covered per module (balanced grant shape, replay
  only on 429, never onto the same shared pool). There is no end-to-end
  scenario that connects two Accounts, exhausts one and observes the router
  move to the other. That scenario is the missing proof of the load-balancing
  goal.
- `live` needs a real Account per Provider and belongs to the staging bring-up.
