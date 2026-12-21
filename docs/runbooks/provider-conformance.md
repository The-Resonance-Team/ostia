# Provider conformance matrix

`bun run check:providers` runs the evidence the repository holds for every
enabled Provider and prints one row each. It uses fake Provider servers and
fixtures only: no network, no real credentials.

| Column     | Meaning                                                                        |
| ---------- | ------------------------------------------------------------------------------ |
| `contract` | The Provider's contract spec in `apps/api/test/contract/` against a fake       |
| `module`   | Every spec under `apps/api/src/modules/<provider>/` (eligibility, replay, ...) |
| `live`     | Always `unverified`: only a real Account proves a Provider works               |

The second table covers orchestration that belongs to no single Provider: the
Router, gateway grants and Flow policy.

A Provider with no spec is `unverified`, never green. The command exits 1 only
when a spec that exists fails. Disabled Providers (`DISABLED_PROVIDER_NAMES`)
are skipped. Options: `--json`, `--provider <name>`.

## Known gaps

- The Router is tested across Providers on two paths: `notify` (headroom
  winner, pins, ties, fallback on quota failure, exhaustion marking) and the
  gateway `act` path of a balanced Direct key across several Accounts of one
  Provider (`router-act-accounts.spec.ts`: most headroom wins, a 429 moves to
  the next allowed Account, an ambiguous failure is not replayed, an Account
  outside the grant is never tried).
- The same fallback is proved across Providers of one Capability on the `act`
  path (the most headroom wins, a 429 moves to the other Provider, all
  exhausted fails without guessing).
- Not covered: a real Provider rejecting a real key.
- `live` needs a real Account per Provider and belongs to the staging bring-up.
