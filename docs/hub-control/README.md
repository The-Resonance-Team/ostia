# Control center

The control center configures, manages and routes work across free-tier providers
(Cloudflare, Oracle Cloud, Vercel and later others). It lives in its own `control/`
namespace because it is a separate product from the rules hub: a NestJS API and a
Next.js dashboard.

Architecture: [docs/adr/0007-control-center.md](../docs/adr/0007-control-center.md).
Current service map: [docs/architecture.md](docs/architecture.md).
Domain vocabulary: [GLOSSARY.md](../GLOSSARY.md) ("Control center").

## Workspace layout

| App           | Stack                                         | Port   | Purpose                                    |
| ------------- | --------------------------------------------- | ------ | ------------------------------------------ |
| `control/api` | NestJS 12, SWC compiler, Bun runtime          | `3001` | Control-plane HTTP API                     |
| `control/ui`  | Next.js 16, React 19, shadcn/ui, Tailwind CSS | `3000` | Dashboard for the control center           |
| `control/mcp` | MCP SDK, local stdio and remote OAuth HTTP    | -      | MCP tools for the Control API |

All are Bun workspaces: `bun install` at the repository root installs them.

## Hosted dashboard and API

Vercel serves the Next.js static export at the root of the Control domain and
one Bun function running NestJS under `/api`. The dashboard uses the same
origin for API calls. Enable Vercel Authentication for **All Deployments**
before deploying, including for the project default domain. Keep the host
protected on every deployment that can change routing or credentials.

The Hub Control state Worker binds the dedicated `hub-control-state` D1
database. Apply its migrations from `control/state` with
`wrangler d1 migrations apply hub-control-state --remote`. Provision
`CONTROL_STATE_SECRET` on both the Worker and Vercel with the same high-entropy
value. Set `CONTROL_STATE_URL` to the Worker URL and set a distinct 32-byte
base64url `CONTROL_STATE_ENCRYPTION_KEY` as a Vercel secret. Keep both values
out of source control. Losing the encryption key prevents decryption of saved
provider credentials.

The hosted API stores quota reservations, routing pins, provider decisions and
encrypted credentials in D1. A notification attempt reserves quota before
sending so concurrent instances share the limit. It counts attempts whose
delivery may have succeeded. Automatic routing skips unknown quotas. Configure
real provider credentials and verified limits explicitly. The TCP proxy stays
on a long-lived host and the stdio MCP adapter runs on the client.

### Git-driven deployments

The `hub-control` Vercel project is connected to `xirothedev/hub`
with production branch `main` and the repository root as its root directory.
`vercel.json` at the root holds the project configuration; the Git build runs
`sh control/deploy/build.sh` and serves `api/control.mjs` (the committed
function entry, which imports the built API) plus the static export from
`control/ui/out`.

The Ignored Build Step is `sh control/deploy/ignore.sh`. It skips the build
(exit 0) unless the push changes control, a workspace it depends on, or
`control/deploy`, `api/` or `vercel.json`; `turbo query affected` cannot see
those non-package paths, so the script diffs them with git as well. It builds
on a missing or unknown previous commit, so a first deployment is never
skipped by accident.

Production promotion is explicit: the project does not auto-assign custom
domains, so a new production deployment stays off `control.resonance.io.vn`
until it is promoted. Sign in on the candidate and check the dashboard,
`/api/health`, providers and settings, then run:

```sh
vercel promote <candidate-url>     # assign the production domain
vercel rollback                    # or: return to the previous deployment
```

Verify that requests without a Vercel session cannot reach the UI, API or
generated deployment URL. Run `bun control/state/test/storage.mjs` to
exercise the storage contract locally.

### Manual deploy (emergency path)

If Git-driven deploys are unavailable, build the current workspace snapshot
without uploading unrelated Hub source:

```sh
release_dir=$(python3 control/deploy/stage.py)
vercel link --cwd "$release_dir" --project hub-control --scope xirothedev --yes
sh control/deploy/vercel-build.sh "$release_dir"
vercel deploy --cwd "$release_dir" --prebuilt --archive=tgz --prod --skip-domain
```

The staged function includes `bunfig.toml` to disable dependency installation
at runtime. It runs with a read-only filesystem and bundles its dependencies
during the build. The Git-driven function imports the built API instead and
needs neither.

## Run

```sh
bun install            # once, from the repository root

# API (http://127.0.0.1:3001)
cd control/api
bun run start:dev      # bun --watch src/main.ts (SWC build: bun run build)
curl http://127.0.0.1:3001/health   # {"status":"ok"}

# UI (http://127.0.0.1:3000)
cd control/ui
bun run dev
```

## Checks and tests

```sh
# API
cd control/api
bun run check          # format:check + lint + typecheck
bun test               # unit tests: every *.spec.ts across the API source
bun run test:e2e       # every test/*.e2e-spec.ts: boots the Nest app and calls its routes
bun run build          # SWC build into dist/

# UI
cd control/ui
bun run check          # lint + typecheck (what CI runs)
bunx oxlint --max-warnings=0
bun run typecheck
bun run build
```

The UI lints with the repository's Oxlint baseline (no per-app ESLint config);
`control/ui/.oxlintrc.json` extends the root config. In CI, `turbo run
test:e2e` runs after `build` for the API.

Vercel CI runs every control task tagged `ci` on each push (`check`, `test`,
`test:contract`, `test:e2e`, `test:tear`, `build`, `lint`, `typecheck`). The
GitHub Actions `checks` job excludes control for that reason; add the
`ci-fallback` label to a pull request (or dispatch the workflow with
`force_all`) to run control there too.

## API notes

- The SWC build is configured in `nest-cli.json` (`"builder": "swc"`, with the
  TypeScript checker kept on for type errors).
- Relative imports carry no file extension (repository convention). Bun resolves
  them, so the dev loop runs the source directly with `bun --watch`.
- `GET /health` answers `{"status":"ok"}` and listens on `PORT` (default `3001`).
- `GET /providers` answers the Provider inventory,
  `[{name, capabilities, configured}]`, and never returns secret material.
- `GET /quotas?capability=` answers the Quota headroom per Provider and
  Capability (`headroomPercent`, `headroom` as a 0-1 fraction, `unknown`,
  `usage`, `configured`, and the shared `reason`); an unknown quota reports
  `headroom: 0` because the router treats it as exhausted.
- `POST /notify {message, provider?, account?}` sends a notification through
  the routed Provider and answers the decision (`provider`, `account`, `reason`,
  `headroomPercent`, `outcome`, `delivery`); `GET /decisions?limit=` answers
  the decision log, newest first. `POST /act` and `POST /provision` take the
  same optional `provider` and `account`.
- `GET /pin` answers the routing pin, `POST /pin {provider}` sets it
  (`{provider: null}` clears it) and `DELETE /pin` clears it. While pinned,
  requests without an explicit Provider route to it with reason `pinned`.
- `GET /settings` answers the runtime configuration (data directory, quota
  window, limits, cache TTL, proxy URL), every Account (`provider`, `account`,
  `note`, `email`) and every Credential field's state per Account (`file`,
  `environment` or `missing`) - never a value.
  `PUT /settings/credentials {provider, account?, capability, field, value}`
  stores one field in the Credentials file (mode 0600); an empty value removes
  it. `POST /settings/accounts {provider, account, note?, email?}` creates an
  Account, `PUT /settings/accounts {provider, account, renameTo?, note?, email?}`
  renames or re-annotates it (a rename moves its credentials) and
  `DELETE /settings/accounts/:provider/:account` deletes it - resources at the
  Provider are untouched.
- `GET /whoami?provider=&capability=&account=` answers one Account's metadata
  and each Credential field's source with its value masked (`sup…oken`) - the
  MCP `whoami` tool and the dashboard use it; a full value is never returned.
- `GET /proxy/status` forwards the data-plane proxy's metrics, or answers 503
  when the proxy is unreachable.
- `GET /network/config` answers the Provider network settings from
  `CONTROL_NETWORK` = `{"<provider>": {"<setting>": "<value>"}}` (for example a
  zone, a region or a tunnel id). These are settings a caller may receive, never
  credentials: secrets stay behind the Credential adapters.

- `GET /adapter-surfaces` lists per-account supported operation depths and provision kinds.
  `GET /credentials-check?provider=&account=&capability=` verifies access via the
  read-only adapter. `GET /routing-preview?operation=&capability=` uses the same
  policy as live routing without running an operation or advancing rotation.
- `GET /decisions/page` filters by provider, account, capability, outcome and date,
  and accepts a `before` cursor. `GET /decisions/trace?id=` accepts a request ID
  or legacy decision ID. `GET /quota-observations` reads cached measurement history for the requested scope.
- `GET /diagnostics` reads the health path. `GET /control-changes` returns the latest
  changes and observes runtime quota-limit differences against the stored baseline.
  Actor labels identify the authenticated API token or operator session type. The
  current access boundary does not provide an individual identity.

## Routing and quotas

Routing follows ADR 0007: a pinned request wins, then the routing pin, otherwise
the configured Provider with the highest **Quota headroom** percentage, ties
rotated round-robin. A Provider whose quota is unknown or exhausted is skipped, and when
none remains the request fails instead of guessing. Every attempt is a recorded
**Routing decision** with `reason` `pinned`, `highest-headroom` or `fallback`.

- **Quota sources**: the v1 source is configuration, `CONTROL_QUOTAS` =
  `{"<provider>": {"<capability>": {"limit": N}}}`; a Provider usage API plugs in
  as another `QuotaUsageSource` without touching the router. Source answers are
  cached for 10 minutes (`QUOTA_CACHE_TTL_MS`). Quota reports and routing
  readiness fetch the current hosted counters in batches.
- **Free allowance guard**: `/notify`, `/act` and a `create` provision
  answer **402 Payment Required** before routing when every Provider Account for
  the Capability has zero headroom (`FreeAllowanceGuard`). A `destroy` provision
  is never blocked (it frees the allowance), and an unknown quota does not
  trigger the guard - the router still fails closed on it. Read and control
  routes (`/inventory`, `/whoami`, `/quotas`, `/decisions`, `/pin`) stay open so
  the caller can inspect and recover.
- **Local counter**: one call per routed request, kept in
  `<data dir>/quota-counter.json` and reset every 30 days.
- **Decision log**: SQLite via `bun:sqlite` (built into Bun) at
  `<data dir>/decisions.sqlite`. SQLite rather than a JSON file because the log
  is append-only and read by the dashboard while the API writes: safe concurrent
  reads, ordered queries with `LIMIT`, no whole-file rewrite per entry.
- **Data directory**: `CONTROL_DATA_DIR`, default `~/.local/share/control`;
  deployments set `/var/lib/control`.

### Notification adapters

Two real adapters sit behind the Credential adapters; both degrade to a clear
"not configured" error and never fake a success.

| Provider       | What it does                                                                                               | Credentials (`notifications`)                                                                               |
| -------------- | ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `cloudflare`   | Posts the message to a Cloudflare Email Worker that sends it through Email Routing                         | `cloudflareApiToken`, `cloudflareEmailEndpoint`, `cloudflareFrom`, `cloudflareTo`                           |
| `oracle-cloud` | Publishes to an OCI Notifications (ONS) topic (the guard topic in `infra/oracle-cloud/platform/budget.tf`) | `oracleOcid`, `oracleUserOcid`, `oracleFingerprint`, `oraclePrivateKey`, `oracleRegion`, `oracleOnsTopicId` |

### Adding a capability adapter

Each Capability is one folder under `control/api/src/capabilities/<capability>/`:

1. `<provider>-<service>.adapter.ts` - one class implementing `CapabilityAdapter`
   for one Provider (for example `oracle-cloud-vcn.adapter.ts`), with an
   options type carrying the Credentials getter and an injectable `fetch`.
2. `<provider>-<service>.adapter.spec.ts` - its spec, with a fake Credentials
   getter and a stub fetch: adapter specs never touch the network.
3. `index.ts` - exports the factory list and the builder:

   ```ts
   export type NetworkAdapterFactory = {
     readonly provider: ProviderName;
     readonly create: (options: NetworkAdapterOptions) => CapabilityAdapter;
   };
   export function createNetworkAdapters(resolve: AdapterCredentials): CapabilityAdapter[] {
     return NETWORK_ADAPTERS.map(({ provider, create }) => create({ credentials: resolve(provider) }));
   }
   ```

Register the factory in that `index.ts` list only. The shared registry
(`providers/capability-adapters.provider.ts`) already calls `createXAdapters`, so
a new adapter needs no wiring there - the Credentials adapters cover every
declared Provider and Capability, and the registry is built from them.

## Credentials

Credential adapters are grouped by Capability (`notifications`, `network`,
`database`) and there is one adapter per Provider. A Provider can hold several
**Accounts** - one per signup, e.g. two Supabase accounts with different emails
- each with its own Credential fields and its own free allowance; routing picks
the Account with the most headroom when a request does not name one. Each
adapter resolves its field names from:

1. the Credentials file (mode `0600`), shaped as
   `{ "__version": 2, "<provider>": { "<account>": { "<capability>": { "<field>": "<value>" } } } }`
   with the account's `__meta` (`note`, `email`) beside the capabilities. A
   legacy document (Capability keys directly under the Provider) is migrated to
   the `default` account on read. `CONTROL_CREDENTIALS_FILE` wins; otherwise
   `/etc/control/credentials.json` is used when it (or `/etc`) is writable, and a
   dev run falls back to `credentials.json` in the data directory
   (`CONTROL_DATA_DIR`, default `~/.local/share/control`), then
2. for the `default` account only, the environment variable named after the
   field (`cloudflareApiToken` reads `CLOUDFLARE_API_TOKEN`).

In Connections → Providers → Cloudflare → API tokens, add a User API token or choose **Discover with saved credentials** to reuse saved management credentials. Control discovers Cloudflare accounts, including memberships visible to the token, and merges overlapping results by Cloudflare Account ID. Choose the **Primary account** for a token with multiple discovered accounts. A single result is selected automatically. **Refresh accounts** updates each token's account list and retains the previous list if discovery fails for that token.

The Cloudflare provider shows **Verified** when every primary account passes all supported Service read checks. One accepting token is sufficient for a read check. The Accounts tab shows access issues on linked accounts independently. Notifications and Monitoring have configuration-only inventory. Actual Cloudflare API requests prefer recent success on the operation and resource, then the token's account coverage, and try another token on an explicit 401 or 403. DNS inventory combines zones visible through tokens linked to the same account. The Email Worker uses its explicitly configured authentication.

Grant **Account Settings Read** for the accounts you want to discover. R2 issuance uses **Account API Tokens Write** to create bucket-scoped keys. Token policy lookup requires **API Tokens Read** or **API Tokens Write**. [List Cloudflare accounts](https://developers.cloudflare.com/api/accounts/methods/list/) · [Create account tokens](https://developers.cloudflare.com/api/accounts/tokens/methods/create/) · [Read token policies](https://developers.cloudflare.com/api/user/tokens/methods/get/).

With `CONTROL_MASTER_KEY` set, the file is encrypted at rest (AES-256-GCM,
scrypt-derived key, random salt and iv per write); without it the file stays
plain JSON for dev. An encrypted file without the key fails closed instead of
reading as empty, and a plaintext file keeps working after a key is
configured (the next write encrypts it). Cloudflare Secrets Store cannot back
this API: its values are only readable from Workers through bindings.

Secret values are never logged or returned: `redact()` replaces them with a fixed
placeholder before anything reaches a log or a response. A Provider counts as
configured when at least one of its Accounts has every field of every
Capability it serves (`GET /whoami` shows one Account's masked state).

The Credentials file can be backed up to OCI Vault and restored from it, so a
lost local file is recoverable: `POST /settings/credentials/backup
{account?, secretName?}` stores the file as a Vault secret (default name
`control-credentials`, created when absent and updated in place when present)
and answers `{secretId}`; `POST /settings/credentials/restore {account?,
secretId}` reads that secret back, requires it to decode as a Credentials
document and writes it atomically (mode `0600`). Neither route returns the
content. Both read the `oracle-cloud` `storage` Credentials: the usual OCI
signature fields plus the optional `oracleVaultManagementEndpoint`,
`oracleVaultId`, `oracleVaultKeyId` and `oracleVaultSecretId`.

The Connections credential editor saves one service's changed fields together through `PUT /settings/service-credentials`. Saved values apply on the next request. **Share with compatible services** makes a saved credential bundle available to other services of the same account. A service can keep its own bundle. `GET /settings` reports field sources and includes the effective OCI resource scope. It keeps credential secrets private. `GET
/inventory?provider=&capability=` reads one Provider's resources and headroom
from its Capability adapter.

On Oracle Cloud, **Connect account** accepts an OCI user API signing key for a commercial tenancy. **Discover regions and compartments** reads region subscriptions and accessible compartments using the entered key. Both selectors allow manual entry. Connecting saves the account and defaults together. **Manage services** lets operators change the account defaults or replace the signing key. Services can override the region, compartment, or signing identity within the tenancy. Existing service-level connections keep their saved scopes.

In **OCI Notifications**, select an active topic from the configured region and compartment or enter its OCID. **Verify access** reads the configured topic. **Publish to topic** sends to the verified account's configured topic through the normal routing and allowance policy and displays the OCI message ID when accepted.

**Verify access** checks configured connections that support a read-only check. The API allows one manual check per Provider per 60 seconds across accounts and operators. Live inventory and provider authorization failures update access history for the credentials used in the request. Routing quota is measured separately.

The scheduled check runs daily at 03:00 Vietnam time (20:00 UTC). On Vercel, `CRON_SECRET` authorizes `GET /api/sample-credentials`. A long-running local API runs the same check on its local timer.

Every page reads the API origin from `NEXT_PUBLIC_CONTROL_API_URL` (default
`http://127.0.0.1:3001`; restart the dev server after changing it) through
`src/lib/control-api.ts`, and every failing page renders the shared
`ApiErrorState` with the origin and a retry.

## UI notes

The dashboard started from the MIT-licensed
[satnaing/shadcn-admin](https://github.com/satnaing/shadcn-admin) template
(TanStack Router + Vite) and was ported to the Next.js App Router:

- **Overview** (`/`) shows routing blockers, quota warnings by capability, provider logos, and measured Control operation totals. Quota cards link to Services, Quotas, and Analytics.
- **Analytics → Quotas** (`/analytics/quotas`, the default) filters every Provider account and service by Capability, Provider and status. It summarizes Available, Low, Exhausted and Unknown, shows used / limit, remaining, the real period and reset, last measurement and the API's reason for an Unknown scope, and opens History filtered to a row. Filters stay in the URL; `/quotas` and `/analytics` redirect here with their query.
- **Analytics → History** (`/analytics/history`) compares quota over time by provider, service and account. It shows provider usage and Control reservations for each measured window. Local Control checks for due work every ten minutes. Hosted collection requires the scheduled state Worker. See [runtime coverage and configuration](docs/flow-implementation-guide.md#runtime-coverage).
- **Providers** (`/providers`) and **Services** (`/services`) open the same scoped Connections and resource detail workflows. Search accepts provider names, product labels such as R2 and QStash, and account names.
- **Inventory** (`/inventory`) browses provider/account/capability scopes. Resource links preserve the scope and selected resource. Adapters return allowlisted provider metadata such as region, status, configuration, and capacity. R2 reads supplementary settings on demand and keeps available sections visible when a request fails.
- **Quotas** lives under Analytics (`/analytics/quotas`); the old `/quotas` route redirects there. Provider billing periods appear in Inventory when exposed by the corresponding provider API.
- **API Keys** has two pages. Manage keys (`/api-keys/manage`) shows issued keys, connection settings, Flow instances and Run history. Create key (`/api-keys/new`) shows the full Flow catalog and the policy status of each definition. The issuance response displays the secret once. [Flow behavior and coverage](docs/flow-implementation-guide.md).
- **MCP Access** (`/mcp-access`) lists and revokes OAuth grants for remote Control MCP clients. [Remote MCP setup](mcp/README.md#remote-mcp-with-oauth).
- **Connections** (`/connections`) shows coverage by provider and check outcomes. Its nested pages manage accounts, service credentials and account activity. Verify access uses the provider's read-only inventory where available and records the result for the current credential set.
- **Settings** (`/settings`) displays runtime configuration and quota settings. Appearance manages dashboard preferences.
- **System health** (`/system`) checks the Control API, durable state, proxy status,
  and upstream TCP reachability. It records changes and observations from diagnostics.
- **Appearance** (`/settings/appearance`) follows the device theme by default and
  supports explicit light and dark preferences.
- `src/lib/tanstack-router.tsx` is a small shim that maps the template's TanStack
  Router calls onto `next/link` and `next/navigation`, so the ported feature code
  keeps its original call sites.
- The template's demo branding was replaced with "Control center". Its
  mock-data pages (users, tasks, apps, chats), demo auth screens and the fake
  profile/account/display/notification settings forms were removed: they had no
  backing API and no control-center meaning. A page with no API behind it shows
  an honest empty state instead of template rows.

## Secrets

Secrets never enter the repository. Credentials are supplied at runtime through
environment variables or the control center's credential adapters (see
ADR 0007), never through committed files. Do not commit `.env` files, tokens,
keys or provider credentials; `.env`/`.env.*` are gitignored and only
`*.env.example` files may be committed.


### Inventory coverage

The catalog covers 46 provider/capability pairs. Forty have remote inventory adapters, including Cloudflare Vectorize, Upstash Vector, Resend domains, AWS Cloud Control, Google Cloud Asset Inventory, and Azure Resource Manager. See the adapter factories under `control/api/src/capabilities` and the notification registry for the source of each resource. Provider APIs can scope inventory to the connected project, organization, region, compartment, or key permissions.

| Provider | Read-only inventory sources and scope |
| --- | --- |
| Cloudflare | Zones, D1, R2, KV, Queues, Workers, Workers AI models, and Vectorize indexes. R2 additionally reads bucket properties, domains, CORS, lifecycle, and locks. |
| Oracle Cloud | Instance, storage, network, database, alarms, logging, APM, dashboard, and billing APIs in the account's configured region and compartment. |
| AWS | Cloud Control lists EC2 instances, Lambda functions, S3 buckets, EBS volumes, RDS instances, and DynamoDB tables in the configured region. Each type requires its Cloud Control and underlying resource discovery permissions. |
| Google Cloud | Asset Inventory lists resource metadata for Compute Engine, Cloud Run, Cloud Functions, Storage, Cloud SQL, Firestore, Spanner, Pub/Sub, Cloud Tasks, Vertex AI, Monitoring, and Logging within the selected project. Enable Asset Inventory and grant the service account `cloudasset.assets.listResource`. |
| Azure | Azure Resource Manager lists subscription resources visible to the service principal. Control shows compute and AI product types, including App Service, VMs, Container Apps, Cognitive Services, and Machine Learning workspaces. |
| Vercel, GitHub | Deployments and workflow definitions available in the configured token's API scope. |
| Neon, Supabase, Turso, Atlas | Database projects, databases, or clusters, plus Supabase buckets and Edge Functions. |
| Upstash, Grafana Cloud, Sentry | Upstash Redis databases, QStash users, and Vector indexes, Grafana stacks, and Sentry projects. |
| Firecrawl, Context7, Resend | Firecrawl team credits, Context7 teamspaces and allowance, and Resend email domains. A sending-only Resend key can dispatch email but needs additional access to list domains. |

Cloudflare notifications and monitoring, OCI notifications, Vercel notifications and monitoring, and Firecrawl AI still show configuration inventory. Cloudflare and OCI notification dispatch remain available through their existing send adapters.
