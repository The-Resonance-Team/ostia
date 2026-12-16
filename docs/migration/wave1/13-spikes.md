# Wave 1.3 - Hosting, state and region spikes

> Ticket: [#9](https://github.com/The-Resonance-Team/ostia/issues/9) - Wave 1.3: spike wildcard host, PostgreSQL and hosting.
> Date: 2026-12-16. Owner: platform/release plus maintainer.
> This is a research record. No product code changed. Scripts ran in `.scratch/`
> (gitignored) and the relevant commands and output are quoted below.

## Summary

| #   | Spike                                                       | Result                                                                                                                                                                                                            | Draft ADR                                                    |
| --- | ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| 1   | Wildcard hostname, TLS, sign-in/callback with two users     | Measured locally with a wildcard certificate and two tenant hosts. Real domain and identity provider are pending the user.                                                                                        | [0022](../../adr/0022-wildcard-hosts-and-tenant-sessions.md) |
| 2   | PostgreSQL reservations, job leases, export/import, restore | All four measured on PostgreSQL 18.7: invariant held under 32 concurrent workers, crashed worker reclaimed in 2 s, restore drill 5.713 s for 217 MB.                                                              | [0020](../../adr/0020-postgresql-durable-state.md)           |
| 3   | Managed container bundle vs Vercel/Worker                   | Compared from public pricing and limits fetched 2026-12-16. Container bundle is about $12.50-15.28/month for beta (the upper bound is a Singapore estimate); the Vercel/Worker split is about $27.19-43.19/month. | [0019](../../adr/0019-beta-hosting-substrate.md)             |
| 4   | One region                                                  | Singapore (ap-southeast-1). Measured TCP connect from Ho Chi Minh City: 50 ms, against 101 ms Mumbai, 130 ms Tokyo, 220.5 ms Oregon, 230 ms Sydney, 232 ms Frankfurt, 266 ms Virginia.                            | [0021](../../adr/0021-beta-region-singapore.md)              |

**Beta recommendation:** run the whole Ostia bundle (API, web, worker, proxy) as containers on one managed container platform - Fly.io Machines is the lowest published bundle estimate in this comparison - in Singapore, put Cloudflare in front for DNS and wildcard TLS, and use managed PostgreSQL in the same region. Estimated beta cost is about $12.50-15.28 per month plus the domain (the upper bound is a Singapore estimate for a second 256 MB proxy machine). The restore drill is measured for a logical restore; the managed point-in-time restore is pending a paid instance and user credentials.

## Method and environment

| Item              | Value                                                                    |
| ----------------- | ------------------------------------------------------------------------ |
| Date              | 2026-12-16                                                               |
| Host location     | Ho Chi Minh City, Vietnam (the beta user's timezone is Asia/Ho_Chi_Minh) |
| Runtime           | Bun 1.4.4, Node.js 26.14.0                                               |
| Container runtime | Docker 29.10.1                                                           |
| Database image    | `postgres:18-alpine` (PostgreSQL 18.7), client `psql` 17.12              |
| TLS test          | OpenSSL local CA plus a wildcard server certificate for `*.ostia.test`   |

The `.test` TLD is reserved for testing, so the local hostnames are not real
infrastructure. Production examples use `ostia.example` as a placeholder; the
real domain is not recorded in this public repository.

Pricing and limit pages were fetched on 2026-12-16 and saved as text. The
sources are:

- Vercel: <https://vercel.com/pricing>, <https://vercel.com/docs/functions/limitations>, <https://vercel.com/docs/cron-jobs/usage-and-pricing>, <https://vercel.com/docs/regions>, <https://vercel.com/docs/domains/working-with-domains>
- Cloudflare: <https://developers.cloudflare.com/workers/platform/pricing/>, <https://developers.cloudflare.com/workers/platform/limits/>, <https://developers.cloudflare.com/queues/platform/pricing/>, <https://developers.cloudflare.com/ssl/edge-certificates/universal-ssl/>
- Fly.io: <https://fly.io/docs/about/pricing/>, <https://fly.io/docs/reference/regions/>
- Railway: <https://railway.com/pricing>, <https://docs.railway.com/networking/domains/working-with-domains>
- Render: <https://render.com/pricing>, <https://render.com/docs/custom-domains>, <https://render.com/docs/regions>
- Neon: <https://neon.com/pricing>, <https://neon.com/docs/introduction/regions>
- Supabase: <https://supabase.com/pricing>, <https://supabase.com/docs/guides/platform/regions>

## Spike 1 - Wildcard hostname, TLS and sign-in/callback with two users

### Method

1. Create a local CA and a server certificate with
   `subjectAltName = DNS:ostia.test, DNS:*.ostia.test`.
2. Run one HTTPS server (Bun) on port 8443 that resolves the tenant from the
   `Host` header: `alice.ostia.test` and `bob.ostia.test` are two users,
   `ostia.test` is the apex.
3. Sign in on the apex, hand a one-time code to the tenant host, and let the
   tenant host set its own session cookie.
4. Run two cookie modes: host-only (correct) and `Domain=ostia.test`
   (deliberate misconfiguration) and compare cross-tenant behavior.
5. Resolve all names to 127.0.0.1 with `curl --resolve`, and verify the
   certificate with the local CA.

### Evidence

Certificate covers the apex and every tenant:

```text
$ openssl x509 -in server.crt -noout -subject -ext subjectAltName
subject=CN = *.ostia.test
X509v3 Subject Alternative Name:
    DNS:ostia.test, DNS:*.ostia.test
```

One certificate serves both tenant hosts, verified against the CA:

```text
$ curl -s -o /dev/null --cacert ca.crt --resolve alice.ostia.test:8443:127.0.0.1 \
    -w 'alice: tls_connect=%{time_appconnect}s total=%{time_total}s http=%{http_code}\n' \
    https://alice.ostia.test:8443/
alice: tls_connect=0.005762s total=0.007382s http=302
bob:   tls_connect=0.004569s total=0.004887s http=302

$ openssl s_client -connect 127.0.0.1:8443 -servername bob.ostia.test -CAfile ca.crt </dev/null
subject=CN = *.ostia.test
issuer=CN = Spike Local CA
Verify return code: 0 (ok)
```

Sign-in and callback keep the session on the tenant host:

```text
POST https://ostia.test:8443/signin (user=alice)
  -> 302 https://alice.ostia.test:8443/auth/callback?code=<one-time>

GET https://alice.ostia.test:8443/auth/callback?code=<one-time>
  -> 302 Location: /
     set-cookie: ostia_session=<sid>; Path=/; HttpOnly; Secure; SameSite=Lax
```

Cookie jar for the host-only mode - the cookie belongs to `alice.ostia.test`:

```text
#HttpOnly_alice.ostia.test  FALSE  /  TRUE  0  ostia_session  <sid>
```

Cross-tenant behavior:

```text
bob / with alice cookie  -> 302 https://ostia.test:8443/signin?return_to=/   (not authenticated)
alice / with bob cookie  -> 302 https://ostia.test:8443/signin?return_to=/   (not authenticated)
alice / with alice cookie -> <h1>alice workspace</h1>
bob / with bob cookie     -> <h1>bob workspace</h1>
```

Deliberate `Domain=ostia.test` misconfiguration - the browser sends alice's
cookie to bob, and the server must reject it by comparing the session user
with the host tenant:

```text
#HttpOnly_.ostia.test  TRUE  /  TRUE  0  ostia_session  <sid>
bob / with alice domain cookie -> <h1>Wrong workspace</h1>
```

### Findings

- One wildcard certificate covers the apex and all tenant hosts. The certificate is the only TLS object to renew, and renewal needs a DNS-01 challenge.
- Host-based tenant resolution and host-only cookies keep two users isolated. A domain-wide session cookie is sent to every tenant, so the server also needs an explicit `session user == host tenant` check. The local test shows the cookie leak and the guard that stops it.
- A wildcard callback URI is not a safe assumption for the identity provider: providers commonly pin exact redirect URIs. The design therefore registers one callback on the apex, exchange the identity-provider code there, and redirect to the tenant host with a single-use, short-lived handoff code. The tenant host then sets its own host-only session cookie. The local test exercises this handoff leg; the identity-provider leg is pending.

### Recommendation

Use `*.ostia.example` for tenant hosts, a Cloudflare-managed wildcard DNS record,
Cloudflare Universal SSL (it covers the root domain and first-level
subdomains), host-only `HttpOnly; Secure; SameSite=Lax` session cookies per
tenant, and a single identity-provider callback on the apex. Never set the
tenant session cookie with `Domain=ostia.example`. See ADR 0022.

### Pending: real domain, DNS and identity provider

These steps need the user's domain, DNS credentials and identity-provider
credentials. They were not run.

```sh
# 1. Wildcard DNS record at Cloudflare (proxied). ZONE_ID, CF_API_TOKEN and
#    ORIGIN_IP come from the user's environment, never from the repository.
export OSTIA_DOMAIN=example.com
dig +short "*.${OSTIA_DOMAIN}"
curl -s -X POST "https://api.cloudflare.com/client/v4/zones/${ZONE_ID}/dns_records" \
  -H "Authorization: Bearer ${CF_API_TOKEN}" \
  -H "Content-Type: application/json" \
  --data "{\"type\":\"A\",\"name\":\"*\",\"content\":\"${ORIGIN_IP}\",\"proxied\":true}"

# 2. TLS: Universal SSL covers *.${OSTIA_DOMAIN} at the first level. If the
#    origin serves its own certificate, issue a wildcard certificate with a
#    DNS-01 challenge instead of an HTTP-01 challenge.

# 3. Identity provider: register exactly one redirect URI,
#    https://${OSTIA_DOMAIN}/auth/callback, then run the two-user test:
#    sign in as user A, open https://a.${OSTIA_DOMAIN};
#    sign in as user B, open https://b.${OSTIA_DOMAIN};
#    confirm that each browser session sees only its own Workspace.
```

### Open risks

- Identity-provider policy for redirect URIs and cookie behavior across the apex-to-tenant redirect.
- Replay of the handoff code: single use, short TTL, bound to the identity session.
- Wildcard certificate renewal depends on DNS-01 access.
- Browser cookie partitioning or third-party cookie changes do not apply to first-party subdomains, but this must be rechecked at Wave 8.

## Spike 2 - PostgreSQL: reservations, job leases, export/import and restore

### Method

`postgres:18-alpine` ran in Docker on 127.0.0.1:55433. A Bun script opened
separate SQL connections as concurrent workers. The schema models a Workspace
quota (`quota.used`, `quota.reserved`), reservations, jobs with a lease, and a
claim log.

```sql
create table quota (
  id int primary key,
  capacity int not null check (capacity > 0),
  used int not null default 0 check (used >= 0),
  reserved int not null default 0 check (reserved >= 0)
);
create table reservation (
  id bigserial primary key,
  quota_id int not null references quota(id),
  units int not null check (units > 0),
  owner text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  released_at timestamptz
);
create table job (
  id bigserial primary key,
  status text not null default 'queued' check (status in ('queued','running','done')),
  lease_owner text,
  lease_expires_at timestamptz,
  attempts int not null default 0,
  done_at timestamptz
);
create table job_claim_log (
  id bigserial primary key,
  job_id bigint not null,
  worker text not null,
  attempt int not null,
  claimed_at timestamptz not null default now(),
  lease_expires_at timestamptz not null
);
```

### 2a. Reservation concurrency

32 workers each attempted 100 reservations of one unit against a quota with
capacity 20, holding each reservation for 50 ms. The correct pattern is one
guarded statement inside a transaction:

```sql
update quota set reserved = reserved + 1
where id = 1 and used + reserved + 1 <= capacity
returning reserved;
-- if a row came back, insert the reservation in the same transaction
```

Measured result, guarded update versus a naive read-then-write:

| Mode                            | Attempts | Reserved | Rejected | Max reserved observed | Active reservations left | Invariant  |
| ------------------------------- | -------- | -------- | -------- | --------------------- | ------------------------ | ---------- |
| Guarded update in a transaction | 3200     | 669      | 2531     | 20                    | 0                        | held       |
| Naive read, then write          | 3200     | 1088     | 2112     | **32**                | **1088 leaked**          | **broken** |

The naive version oversubscribed the quota (32 reserved against capacity 20)
because the read and the write are not one atomic step, and its release left
the reservation rows open (1088 leaked). The guarded version never exceeded
the capacity and left no reservation behind.

### 2b. Job lease

800 jobs, 8 workers, a 2 s lease and 50 ms of work per job. One worker claimed
three jobs and then stopped heartbeating (simulated crash). The claim is:

```sql
update job set status = 'running', lease_owner = $worker,
  lease_expires_at = now() + interval '2 seconds', attempts = attempts + 1
where id = (
  select id from job
  where status = 'queued' or (status = 'running' and lease_expires_at < now())
  order by id limit 1 for update skip locked
)
returning id, attempts;
-- complete with fencing: where id = $id and lease_owner = $worker and attempts = $attempt
```

Measured result:

```json
{
  "jobs": 800,
  "workers": 8,
  "leaseSeconds": 2,
  "wallMs": 6276,
  "jobsPerSec": 127,
  "claimed": 801,
  "completed": 800,
  "fencedLateCompletions": 1,
  "reclaimedClaims": 1,
  "claims": 801,
  "done": 800,
  "not_done": 0,
  "max_attempts": 2,
  "reclaimed_jobs": 1,
  "overlapping_leases": 0
}
```

Every job completed exactly once. The crashed worker's last job was reclaimed
after the lease expired (one extra claim), and its late completion was rejected
by the fencing condition (one fenced completion). No two valid leases
overlapped.

### 2c. Export and import

Logical backup of a 217 MB database with five tables (650,502 rows,
including JSONB payloads and four secondary indexes):

| Step              | Command                                             | Measured                 |
| ----------------- | --------------------------------------------------- | ------------------------ |
| Dump              | `pg_dump -Fc -f drill.dump ostia_drill`             | 1.884 s, 8,847,961 bytes |
| Restore, parallel | `pg_restore -j 4 -d ostia_drill drill.dump`         | 2.499 s                  |
| Restore, serial   | `pg_restore -j 1 -d ostia_restore_j1 drill.dump`    | 4.952 s                  |
| Verify            | per-table `count(*)` and `md5(string_agg(t::text, ' | ' order by id))`         | 2.776 s, all five tables matched |

A tenant-scoped export used `COPY (select * from flow_run where workspace_id = $1 order by id) TO ... CSV HEADER`
and imported it into a fresh table:

```text
COPY 75000                Time: 426.262 ms     (export)
COPY 75000                Time: 1081.047 ms    (import)
source   75000  90cb6b328e1909771856258f99566a01
imported 75000  90cb6b328e1909771856258f99566a01
```

This is the logical export/import path for data portability and the Wave 7
migration; it is not a physical backup.

### 2d. Restore drill

The drill simulated a total loss of the database right after the last logical
backup: take the dump, declare the incident, drop the database, recreate it,
restore, and verify every table by count and digest.

| Phase                                         | Measured                                                |
| --------------------------------------------- | ------------------------------------------------------- |
| Dump                                          | 1.884 s                                                 |
| RPO exposure (time from dump end to incident) | 55 ms in the drill; the real RPO is the backup interval |
| Restore (`pg_restore -j 4`)                   | 2.499 s                                                 |
| Verify (counts plus digests)                  | 2.776 s                                                 |
| **RTO (incident to verified)**                | **5.713 s**                                             |
| Manifest match                                | yes (all five tables)                                   |

Scope: this measures the data-restore step on the same host with a 217 MB
database. It does not measure provisioning a new managed instance, DNS, or
application start. The beta target in the source plan is RTO <= 4 h and
RPO <= 24 h; this drill shows that the logical part is far below that, and the
provider's point-in-time restore is the remaining unmeasured part.

Pending managed point-in-time restore (needs a paid managed instance and
credentials):

```sh
# 1. Confirm the provider's PITR window and retention in its console.
# 2. Note the target time and the last known good timestamp.
psql "$DATABASE_URL" -c "select now(), pg_postmaster_start_time();"
# 3. Restore to the target time with the provider's restore-to-new-instance
#    command or console, then point a staging DATABASE_URL at the new instance.
# 4. Verify the same way as the drill:
psql "$RESTORED_URL" -c "select count(*), md5(string_agg(t::text, '|' order by id)) from audit_log t;"
# 5. Record incident-to-verified duration and compare it with the 4 h RTO target.
```

### 2e. Tenant scoping and row-level security

RLS was tested as defense in depth with a non-owner role, `app.workspace_id`
as the tenant context, and rows for two Workspaces.

```text
context A (set local)              visible=2  alpha=2
context B (set local)              visible=1
cross-tenant insert as B into A    ERROR: new row violates row-level security policy
session-level SET for A, no reset  request 1 visible=2
  next request for B, no SET       request 2 visible=2  leaked=alpha note 1
after RESET                        request 3 visible=0   (fail closed)
```

Findings: `SET LOCAL` inside each transaction scopes correctly. A session-level
`SET` leaks the previous tenant into the next request on a pooled connection.
The policy form `workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid`
fails closed after reset instead of raising a cast error. RLS is defense in
depth, not a replacement for the application tenant filter.

### Recommendation

Use managed PostgreSQL as durable state, with the guarded reservation update,
`SKIP LOCKED` plus lease expiry plus fencing for jobs, `SET LOCAL` tenant
context in every transaction (never session-level), and both provider PITR and
a daily logical dump. See ADR 0020.

### Open risks

- Transaction-pooling proxies and `SET LOCAL`: verify the chosen pooler in Wave 2.
- Long transactions block vacuum; reservation and job transactions must stay short.
- Managed plan limits (connections, storage, IOPS) and PITR retention must be checked when the instance is bought.
- Restore of a larger database and of the full application has not been measured.

## Spike 3 - Hosting: managed container bundle vs Vercel/Worker

### Options compared

- **A - Current-style split:** web and API on Vercel, edge/background work on Cloudflare Workers, managed PostgreSQL, and a separate VM for the TCP proxy (Hub's ADR 0007 shape).
- **B - Managed container bundle:** all Ostia processes (API, web, worker, proxy) as containers on one managed platform - Fly.io Machines, Railway or Render - plus managed PostgreSQL in the same region.
- **C - Single VPS with Docker Compose:** the cost floor, but it carries all host operations. It is not recommended for beta and has no measured price here.

### Comparison

| Dimension                        | A: Vercel + Workers                                                                                                                                                                 | B: Managed container bundle                                                                              | Evidence                                    |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| Beta compute cost                | Vercel Pro $20 + Workers Paid $5 = $25                                                                                                                                              | Fly 1 GB in Singapore $8.50; 512 MB $3.69 in Fly's US base regions                                       | Pricing pages, 2026-12-16                   |
| Managed PostgreSQL               | Neon Free $0 (Launch example $16) or Supabase Pro $25                                                                                                                               | Fly Managed Postgres Developer $4                                                                        | Pricing pages                               |
| TCP proxy / long-running process | Needs a VM: Fly 256 MB $2.19 US base, or existing Oracle free tier                                                                                                                  | Runs beside the bundle                                                                                   | ADR 0007; Fly pricing                       |
| Total beta estimate              | **$27.19-43.19/month**                                                                                                                                                              | **$12.50-15.28/month**                                                                                   | See cost table                              |
| Background worker limits         | Vercel Functions: 300 s Hobby, 800 s Pro (1800 s beta); cron 1/day Hobby, 1/min Pro. Workers: 30 s CPU default, 5 min max per invocation, 15 min per Cron Trigger, Queues available | No invocation duration limit while the process runs; own scheduler loop; platform restarts the container | Vercel and Cloudflare docs                  |
| DNS and TLS                      | Vercel wildcard needs a DNS challenge via Vercel nameservers or delegation; Cloudflare Universal SSL covers apex plus first-level wildcard                                          | Platform wildcard domain (Fly certificates, Render and Railway wildcard support) or Cloudflare in front  | Vercel, Cloudflare, Render and Railway docs |
| Network                          | Serverless egress; no inbound TCP listener for the proxy; edge anycast                                                                                                              | Full inbound and outbound TCP, private network to the database in the same region                        | ADR 0007; platform docs                     |
| Operations                       | Two or three substrates plus a proxy VM to patch; fewer host tasks                                                                                                                  | One platform for every process; container images, health checks and restarts are yours to configure      | -                                           |

Published prices used (fetched 2026-12-16):

- Vercel Pro: $20/month including $20 of usage credit. Maximum function duration: Hobby 300 s, Pro 800 s (1800 s extended beta). Cron jobs: Hobby once per day, Pro once per minute.
- Cloudflare Workers Paid: $5/month account minimum. CPU time default 30 s, maximum 5 min per invocation, 15 min per Cron Trigger invocation. Queues include 1,000,000 operations/month, then $0.40/million.
- Fly.io: `shared-cpu-1x` 512 MB $3.69/month and 1 GB $6.70/month (Ashburn/Secaucus base), 1 GB in Singapore $8.50/month; Managed Postgres Developer $4/month with storage included; Fly's own example is "a small web app with Managed Postgres about $9 a month".
- Railway: Hobby $5/month minimum usage including $5 of credit; Pro $20 minimum.
- Render: web service 512 MB/0.5 CPU $7/month; Postgres 256 MB $6/month; Singapore is a listed region.
- Neon: Free $0 with 100 compute-hours/month; Launch is usage-based (the "side project or MVP" example is $16/month). Singapore is a supported region.
- Supabase: Pro $25/month including $10 of compute credit; Singapore is a supported region.

### Beta cost estimate

Assumptions: one beta user, one Personal Workspace, always-on API and worker,
low traffic, 217 MB database, egress inside the included allowance, and a
domain paid separately (about $10-15/year).

| Line        | A: Vercel + Workers                                   | B: Fly bundle                                                                                | B': Render bundle       |
| ----------- | ----------------------------------------------------- | -------------------------------------------------------------------------------------------- | ----------------------- |
| App compute | Vercel Pro $20.00                                     | Fly 1 GB `sin` $8.50                                                                         | Render web 512 MB $7.00 |
| Edge/queue  | Workers Paid $5.00                                    | included in the process                                                                      | included                |
| PostgreSQL  | Neon Free $0.00 (Launch $16.00)                       | Fly Managed Postgres $4.00                                                                   | Render Postgres $6.00   |
| TCP proxy   | Fly 256 MB $2.19 US base (or $0 on existing free OCI) | same machine                                                                                 | same machine            |
| **Total**   | **$27.19** (Neon Free) / **$43.19** (Neon Launch)     | **$12.50** (one machine) - **$15.28** (proxy on a second 256 MB machine, Singapore estimate) | **$13.00**              |

Railway is about $5 minimum plus usage; its usage was not measured.

Fly's price table is for Ashburn and Secaucus, its lowest-priced regions, and
Fly states that machine prices vary by region; only the 1 GB Singapore price
($8.50) is published. The 512 MB and 256 MB figures above are therefore US base
prices. The Singapore upper bound scales the 256 MB price by the published
1 GB ratio (8.50/6.70): 8.50 + 4.00 + 2.78 = about $15.28. Confirm the exact
Singapore prices at purchase.

### Findings

- The container bundle is roughly half the cost of the Vercel + Workers split at beta, and the gap grows if Neon Launch replaces the Free plan.
- The background worker and the TCP proxy need long-lived processes. Vercel functions end at 300-800 s and Workers have a CPU ceiling, so those parts would still need a VM or container. The bundle removes that extra substrate.
- Cloudflare should stay in front for DNS and TLS either way. Universal SSL covers the apex and first-level wildcard for free.
- Vercel's advantage is less host operations. At beta with one user, that advantage does not pay for two substrates and a proxy VM.

### Recommendation

Use option B for the beta: one managed container platform (Fly.io Machines as the lowest published bundle estimate in this comparison, Railway or Render as alternates) running the whole bundle in Singapore, with Cloudflare DNS and managed PostgreSQL in the same region. Revisit at Wave 8 (production readiness) and Wave 10 (beta expansion). See ADR 0019.

### Open risks

- Single platform and single region: a provider outage stops the beta.
- Fly Managed Postgres plan limits and backup retention must be checked before buying.
- Container operations (images, health checks, restarts, logs) become our work.
- Prices change; the numbers above are dated and must be rechecked at purchase.
- Vendor lock-in is low at the application level (Docker images) but the deployment configuration is platform-specific.

## Spike 4 - Region

### Method

TCP connect and TLS handshake times were measured from the dev host in Ho Chi
Minh City, Vietnam, to the AWS S3 regional endpoint of each region (six samples
each, median). This host is in the same city and timezone as the beta user, so
it is a fair first-order proxy; it is not a user-device measurement. Region
availability was taken from each provider's region docs.

### Evidence

Median of six samples, 2026-12-16:

| Region                       | TCP connect | TLS handshake |
| ---------------------------- | ----------- | ------------- |
| **ap-southeast-1 Singapore** | **50.0 ms** | **87.5 ms**   |
| ap-south-1 Mumbai            | 101.0 ms    | 199.5 ms      |
| ap-northeast-1 Tokyo         | 130.0 ms    | 248.0 ms      |
| us-west-2 Oregon             | 220.5 ms    | 482.5 ms      |
| ap-southeast-2 Sydney        | 230.5 ms    | 469.0 ms      |
| eu-central-1 Frankfurt       | 232.5 ms    | 453.0 ms      |
| us-east-1 Virginia           | 266.0 ms    | 522.0 ms      |

Singapore is the closest region: about 2x better than Mumbai, 2.6x better
than Tokyo, and 4.4-5.3x better than the US, EU and Sydney for a round trip in
this sample. A repeat run from the same host kept Singapore first but changed
the absolute medians (Singapore 88-90 ms, Tokyo 158-162 ms, Mumbai 170-191 ms,
Sydney 168-249 ms), so the ranking is the stable result and the multipliers
are indicative. The database round trip dominates API latency, so the database
and the API must be in the same region.

Provider availability in Singapore:

| Provider | Singapore region                  | Source               |
| -------- | --------------------------------- | -------------------- |
| Vercel   | `sin1`                            | Vercel regions doc   |
| Fly.io   | `sin`                             | Fly regions doc      |
| Render   | Singapore                         | Render regions doc   |
| Railway  | Singapore                         | Railway regions doc  |
| Neon     | `aws-ap-southeast-1`              | Neon regions doc     |
| Supabase | `ap-southeast-1` (Southeast Asia) | Supabase regions doc |

### Recommendation

Pick Singapore (`ap-southeast-1`) as the single beta region, for PostgreSQL,
the container bundle, and any regional edge configuration. See ADR 0021.

### Open risks

- A single region has no failover. The provider's own multi-AZ offer and backup restore are the disaster plan until a second region is justified.
- If beta users appear outside Vietnam, this measurement must be repeated from their location.
- Network paths from the user's ISP can differ from this host's path.

## Restore drill summary (acceptance)

| Item               | Result                                                                                                                                                                 |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Measured duration  | **5.713 s** RTO from incident to verified restore of a 217 MB database (0.44 s to drop and recreate, 2.499 s restore, 2.776 s verification), plus 1.884 s for the dump |
| Method             | Logical `pg_dump -Fc` / `pg_restore -j 4`, with per-table count and MD5 manifest comparison                                                                            |
| Managed PITR drill | **Unmeasured** - needs a paid managed instance and credentials; the exact steps are in section 2d                                                                      |

## Pending user actions

1. Provide the production domain and Cloudflare DNS access, then add the wildcard record (section 1) and verify Universal SSL.
2. Register one identity-provider redirect URI on the apex (`https://<domain>/auth/callback`) and run the two-user sign-in test (section 1).
3. Buy the beta PostgreSQL instance and container platform, then run the managed point-in-time restore drill (section 2d) and record its duration.
4. Confirm the beta region and provider account before Wave 2 deploys staging.

## Open risks and follow-ups

- [ ] Two-user wildcard sign-in against the real identity provider and domain.
- [ ] Managed PITR restore drill on the paid instance; record RTO.
- [ ] Verify the connection pooler supports `SET LOCAL` in transaction mode.
- [ ] Load test onboarding and reservation concurrency at the expected beta scale (Wave 8).
- [ ] Re-check prices before purchase; all cost figures are dated 2026-12-16.
- [ ] Decide the identity provider and invite-only vs self-signup (still open in issue #1).
