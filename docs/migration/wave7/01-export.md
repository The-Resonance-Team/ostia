# Wave 7.1 - Versioned export with checkpointing

> Ticket: [#65](https://github.com/The-Resonance-Team/ostia/issues/65) - Wave 7.1: export tool with version and checkpoint.
> Owner: API/data + Platform/release. Written 2026-12-18.
> Tool: `apps/worker/src/export`, CLI `apps/worker/src/export-cli.ts`.

The export copies Hub's hosted Control state into one encrypted snapshot that
Wave 7.2 imports into the target Workspace. It reads Hub (or a redacted
fixture) and writes only to the output directory; in this repository that
directory belongs under `.scratch/`.

## Sources and namespaces

| Source                                                                                              | Unit                       | Namespace       |
| --------------------------------------------------------------------------------------------------- | -------------------------- | --------------- |
| D1 `provider_accounts`, `credentials`                                                               | one table each             | `account`       |
| D1 `quota_counts`, `quota_window`, `exhausted_quotas`, `quota_observations`, `quota_limit_baseline` | one table each             | `quota`         |
| D1 `routing_state`, `routing_decisions`                                                             | one table each             | `routing`       |
| D1 `control_records`                                                                                | one table                  | `flow`          |
| D1 `control_changes`, `health_observations`, `collector_runs`                                       | one table each             | `audit`         |
| D1 `access_keys`                                                                                    | one table                  | `access`        |
| `CONTROL_DATA_DIR`                                                                                  | one file each, recursively | `local-storage` |

The D1 side is exactly Hub's Control schema after migrations 0001-0007 (14
tables, the same set as `fixtures/migration/wave0/hosted-d1/schema.sql`). The
tool refuses a database with a missing or extra table, so a later Hub
migration cannot silently leave data behind. `control_records` keeps every
collection (Flow instances, Runs, MCP authorizations, key retirements and
rotations, allowances, drift, credential checks) in one unit; Wave 7.2 splits
it by collection when it maps records.

Local storage is exported as opaque files, not parsed rows: Hub keeps SQLite
databases and JSON files there, and their interpretation belongs to the import
mapping. Every regular file below `--local-dir` is copied, so a file Hub adds
later is not lost. The manifest lists the known Hub file names that were
absent.

## Running it

The snapshot passphrase comes from `OSTIA_EXPORT_KEY` and is never a command
line argument. It must be at least 16 characters. Its KDF parameters are
recorded in the manifest.

```sh
cd apps/worker
OSTIA_EXPORT_KEY='<passphrase>' bun run export -- \
  --d1 /path/to/control-state.sqlite \
  --local-dir /path/to/control-data \
  --out ../../.scratch/wave7-export \
  --owner beta-workspace \
  --ttl 7d
```

`--d1` accepts a D1-compatible SQLite file: a local D1 database, or a D1
export loaded into SQLite. It is opened read-only. At least one of `--d1` and
`--local-dir` is required. Other flags: `--fresh` (replace an earlier export
and its checkpoint), `--keep-parts` (keep the plaintext parts after success),
`--quiet`, `--help`, `--version`.

```sh
bun test test/export.test.ts   # from apps/worker
```

## Manifest

`manifest.json` is written last and describes the whole export:

| Field                 | Meaning                                                                                                                                                       |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `formatVersion`       | Manifest format version (1). A reader checks it first.                                                                                                        |
| `tool`                | Export tool name and version.                                                                                                                                 |
| `owner.workspace`     | The target Workspace the snapshot is for.                                                                                                                     |
| `ttl`                 | Seconds and the absolute `expiresAt` timestamp; the TTL starts when the export completes.                                                                     |
| `run`                 | Run id, `startedAt`, `completedAt`, and `randomized`: the fields that intentionally differ between two exports of the same data.                              |
| `source.hostedD1`     | Schema version (`hub-control-d1:0001-0007`), a checksum of the actual table/column shape, and the table count.                                                |
| `source.localStorage` | File count and the known Hub files that were missing.                                                                                                         |
| `namespaces`          | Per namespace: unit count, record count, bytes and a rollup checksum.                                                                                         |
| `units`               | One entry per table or file: id (`d1:<table>` or `local:<path>`), namespace, kind, source, records, bytes and SHA-256. Table units also record their columns. |
| `totals`              | The same summary over every unit. Its `checksum` is the export's content checksum.                                                                            |
| `snapshot`            | Bundle bytes and checksum, cipher algorithm and KDF, the authenticated context, salt, IV, tag, ciphertext bytes and checksum.                                 |

Checksums are prefixed with the algorithm (`sha256:`). A namespace checksum is
the SHA-256 of its sorted `unit id + checksum` lines, and `totals` rolls up every
unit the same way, so it does not depend on export order.

## Snapshot bundle and encryption

The plaintext bundle is one canonical JSON header line followed by each part
file in manifest order. The header repeats every unit's id, byte length and
checksum, so an importer can split and verify the stream without the manifest.
It carries no timestamps or TTL: the same source data produces the same bundle
bytes.

The bundle is encrypted to `snapshot/export.snapshot.enc`:

```text
"OSTIAEXP" (8) | version (1) | salt (16) | iv (12) | ciphertext | tag (16)
```

- Key: scrypt(passphrase, salt, 32 bytes) with N=2^15, r=8, p=1, recorded in the manifest.
- Payload: AES-256-GCM.
- Authenticated data: canonical JSON of the manifest format version, owner
  Workspace, TTL expiry and content checksum. A snapshot moved to another
  manifest, or one whose owner/TTL/checksum was edited, fails authentication.
- Decryption rebuilds that context from the manifest fields rather than
  trusting the stored string, refuses a TTL that has already expired, and
  writes the plaintext only after the GCM tag verifies: a rejected snapshot
  leaves no unauthenticated plaintext on disk.

## Checkpoint and resume

`checkpoint.json` is rewritten atomically after every unit. It records the
format and tool version, a source fingerprint (schema, table counts, local file
sizes and mtimes), owner, TTL, the run start time and every completed unit with
its evidence.

- A rerun with the same output directory skips completed units after
  re-hashing their part files; the manifest is then identical to an
  uninterrupted run.
- A checkpoint from a different source, owner, TTL or tool version is refused;
  `--fresh` starts over.
- After success the parts and checkpoint are deleted unless `--keep-parts` is
  set, so plaintext state does not outlive the encrypted snapshot.

## Reproducibility

Two exports of the same source with the same owner and TTL have the same unit,
namespace and total counts and checksums, and the same plaintext bundle
checksum. Only the fields listed in `run.randomized` differ: the run id, the
timestamps, the TTL expiry, the authenticated context string (it contains the
expiry), and the snapshot's salt, IV, tag and ciphertext checksum. The test
compares two runs after deleting exactly those fields.

## Out of scope

- Mapping legacy records and creating the target Workspace: Wave 7.2
  (`db/import`, see [02-import.md](./02-import.md)).
- Restore and cutover rehearsal: Wave 7.3 ([03-rehearsal.md](./03-rehearsal.md), [rehearsal-report.md](./rehearsal-report.md)).
- Reading a remote Cloudflare D1 over HTTP: the tool takes a SQLite file, which
  is what D1 exports and local D1 databases are.
