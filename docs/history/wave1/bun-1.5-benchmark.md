# Bun 1.4.5 -> 1.5.0 benchmark

Date: 2026-12-20. Machine: shared 16-core Linux, 31.8 GB RAM, load average ~83 during both runs (other agent workloads active), PostgreSQL running but not exercised.

## Method

Same commands and repository state before and after the upgrade; 3 runs each, median used. Warm runs (first run after a change is cold). Bun 1.5.0 installed from the official release archive; the 1.4.5 binary was kept as a backup and removed after the comparison.

| Benchmark                                          | Bun 1.4.5                                           | Bun 1.5.0                                                      | Change                      |
| -------------------------------------------------- | --------------------------------------------------- | -------------------------------------------------------------- | --------------------------- |
| `bun check -p tsconfig.json` (apps/api, 683 files) | 0.74 / 0.61 s (median 0.68 s; checker 423 / 308 ms) | 0.67 / 0.24 / 0.18 s (median 0.24 s; checker 133 / 17 / 16 ms) | about 2.8x faster warm      |
| `bun run test` (apps/api, 481 tests)               | 8.74 / 7.65 / 7.16 s (median 7.65 s)                | 7.04 / 6.39 / 6.52 s (median 6.52 s)                           | about 15% faster            |
| `bun install --frozen-lockfile`                    | 0.26 / 0.08 / 0.09 s                                | 0.14 s (no changes)                                            | not meaningful (warm cache) |

The lockfile did not change (`bun install` reports no changes). All 9 workspaces pass `bun run check` under 1.5.0; the API scope guard still reports 663 of 666 files checkable.

## Caveats

The machine is shared and heavily loaded, so absolute times vary; treat these as indicative ratios, not a capacity plan. The typechecker improvement is the clear one; the test-suite gain is smaller.
