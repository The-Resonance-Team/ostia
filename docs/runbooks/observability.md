# Observability runbook

Status: **dashboards, alert rules and routes are committed; the monitoring
stack is not provisioned**. Nothing here claims a live dashboard: the config is
ready to import, and the section
[Metric sources](#metric-sources) says which data exists today and which needs
staging bring-up.

## What is wired

| Piece          | Where                                                 | Behavior                                                                                                                            |
| -------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| API metrics    | `GET /metrics` on the API                             | Prometheus text: `ostia_http_requests_total`, `ostia_http_responses_total{status}`, `ostia_counter_total{name}`, `ostia_build_info` |
| Proxy metrics  | `GET /metrics` on the proxy status listener           | `ostia_proxy_active_connections`, `ostia_proxy_connections_total`, byte counters, `ostia_proxy_last_error`, uptime                  |
| API dashboard  | `infra/observability/dashboards/api-overview.json`    | Environment selector, request-ID log panel, request rate, 5xx ratio, proxy and readiness panels                                     |
| Jobs dashboard | `infra/observability/dashboards/jobs-collectors.json` | Job status, oldest queued job, expired leases, dead jobs, audit outbox, collector freshness                                         |
| Alert rules    | `infra/observability/alerts/rules.yml`                | Availability, TLS, proxy, job queue, quota collection and recovery rules; every rule names an owner                                 |
| Alert routes   | `infra/observability/alerts/alertmanager.yml`         | Owner-based routes to `platform-oncall` and `release-owner`; placeholder webhooks only                                              |
| Config check   | `bun run check:observability`                         | Validates the JSON/YAML above, owner coverage and placeholder hostnames; runs in `test:scripts` in CI                               |

## Environments

Staging and production are separate stacks: one Prometheus, Alertmanager and
Grafana per environment, with separate credentials (the same separation the
deploy pipeline enforces). The `environment` label comes from the scrape
target, so a single dashboard shows one environment at a time and an alert for
staging never pages for production. Never point a staging dashboard at the
production datasource.

## Request IDs

`requestTelemetry` (`apps/api/src/platform/request-telemetry.ts`) accepts an
incoming `x-request-id` or generates one, returns it on the response, and logs
it in the `http.request` record with method, path, status and duration. The
API dashboard's **Request ID** textbox filters the Loki panels by that value:

1. Copy `x-request-id` from the failing response (or from the error report).
2. Open **Ostia API overview**, choose the environment, paste the ID.
3. The two log panels show every line of that request; the 5xx ratio panel
   shows whether it was an isolated failure.

A metric label per request ID would be unbounded, so the correlation is in the
logs, not in Prometheus.

## Metric sources

| Source                     | Status   | Metrics                                                    | Setup                                                                                      |
| -------------------------- | -------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| API `/metrics`             | **Live** | HTTP counters, build info                                  | Scrape `ostia-api` with `environment` from the deployment                                  |
| Proxy `/metrics`           | **Live** | Relay connections, bytes, last-error flag                  | Scrape `ostia-proxy` with the status token as a custom header                              |
| Loki                       | PENDING  | Request-ID and error logs                                  | Ship the API's JSON stdout to Loki; set `OSTIA_LOG_FORMAT=json`                            |
| blackbox exporter          | PENDING  | `probe_success`, `probe_ssl_earliest_cert_expiry`          | See the exact scrape config below                                                          |
| PostgreSQL monitoring role | PENDING  | Job queue, collector and outbox panels                     | See the exact role and datasource steps below                                              |
| Queue/backup exporter      | PENDING  | `ostia_job_*`, `ostia_quota_collector_*`, `ostia_backup_*` | Only needed for the rules that are marked PENDING; the dashboards read PostgreSQL directly |

### Exact steps: blackbox exporter

1. Deploy `blackbox_exporter` next to Prometheus in each environment.
2. Add two modules: `http_2xx` (ordinary HTTP probe) and `http_2xx_tls`
   (the same probe with `tls_config: { server_name: <tenant-host> }`).
3. Add these scrape jobs, replacing the placeholder hosts with the environment's real values kept outside the repository:

```yaml
- job_name: ostia-ready
  metrics_path: /probe
  params: { module: [http_2xx] }
  static_configs: [{ targets: ['https://<api-host>/ready'] }]
  relabel_configs:
    - { source_labels: [__address__], target_label: __param_target }
    - { target_label: __address__, replacement: '<blackbox-host>:9115' }
    - { source_labels: [__param_target], target_label: instance }
- job_name: ostia-wildcard-tls
  metrics_path: /probe
  params: { module: [http_2xx_tls] }
  static_configs: [{ targets: ['https://<tenant-host>/health'] }]
  relabel_configs:
    - { source_labels: [__address__], target_label: __param_target }
    - { target_label: __address__, replacement: '<blackbox-host>:9115' }
    - { source_labels: [__param_target], target_label: instance }
```

The TLS job is the wildcard probe: a handshake against a tenant host that must
present the wildcard certificate. `probe_ssl_earliest_cert_expiry` then drives
the expiry alert.

### Exact steps: PostgreSQL monitoring role

The tenant tables force row-level security, so a plain read-only role sees no
rows. In each environment database:

```sql
CREATE ROLE ostia_monitor LOGIN PASSWORD '<from the secret store>';
GRANT pg_read_all_data TO ostia_monitor;
ALTER ROLE ostia_monitor BYPASSRLS; -- monitoring only: no writes, no tenant access from the app
```

Then add a Grafana PostgreSQL datasource for `ostia_monitor` (TLS required,
read-only), import `jobs-collectors.json`, and select that datasource. This
role is never used by the application and never has write grants.

## Dashboards

| File                   | UID                     | Variables                                         | Panels                                                                                                                  |
| ---------------------- | ----------------------- | ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `api-overview.json`    | `ostia-api-overview`    | `environment` (Prometheus), `requestId` (textbox) | Scrape up, status rates, 5xx ratio, readiness, request-ID logs, error logs, proxy connections                           |
| `jobs-collectors.json` | `ostia-jobs-collectors` | `environment` (constant)                          | Job status table, oldest queued, expired leases, dead jobs, audit outbox, collector freshness, expiring quota snapshots |

Import through Grafana's **Dashboards → New → Import** and pick the environment's
datasources for the `${DS_...}` placeholders. Do not edit a dashboard in the UI
without exporting it back into this repository.

## Alerts and owners

| Alert                              | Severity | Owner           | Route             | Data                                        |
| ---------------------------------- | -------- | --------------- | ----------------- | ------------------------------------------- |
| `OstiaApiScrapeDown`               | critical | platform-oncall | `platform-oncall` | Live                                        |
| `OstiaApiErrorRateFastBurn`        | critical | platform-oncall | `platform-oncall` | Live (all traffic, not only the admin path) |
| `OstiaApiErrorRateSlowBurn`        | warning  | platform-oncall | `platform-oncall` | Live (all traffic)                          |
| `OstiaReadinessDown`               | critical | platform-oncall | `platform-oncall` | PENDING(blackbox)                           |
| `OstiaWildcardTlsHandshakeFailing` | critical | platform-oncall | `platform-oncall` | PENDING(blackbox)                           |
| `OstiaWildcardCertificateExpiring` | warning  | platform-oncall | `platform-oncall` | PENDING(blackbox)                           |
| `OstiaProxyScrapeDown`             | critical | platform-oncall | `platform-oncall` | Live                                        |
| `OstiaProxyRelayError`             | warning  | platform-oncall | `platform-oncall` | Live                                        |
| `OstiaJobQueueBacklog`             | warning  | platform-oncall | `platform-oncall` | PENDING(queue-exporter)                     |
| `OstiaJobLeaseExpired`             | warning  | platform-oncall | `platform-oncall` | PENDING(queue-exporter)                     |
| `OstiaJobQueueDead`                | warning  | platform-oncall | `platform-oncall` | PENDING(queue-exporter)                     |
| `OstiaQuotaCollectorStale`         | warning  | platform-oncall | `platform-oncall` | PENDING(queue-exporter)                     |
| `OstiaAuditOutboxBacklog`          | warning  | platform-oncall | `platform-oncall` | PENDING(queue-exporter)                     |
| `OstiaBackupStale`                 | critical | release-owner   | `release-owner`   | PENDING(backup-evidence)                    |
| `OstiaRestoreDrillStale`           | warning  | release-owner   | `release-owner`   | PENDING(backup-evidence)                    |

The two owners are the only routes: `platform-oncall` for runtime and
`release-owner` for backup, restore and release evidence. The webhook
receiver URLs in `alertmanager.yml` are placeholders under `.invalid`; the real
contact points are environment secrets and are never committed.

## Provisioning at staging bring-up

1. Verify a free-compatible observability path under
   [ADR 0023](../adr/0023-free-only-hosting.md), with separate credentials per
   environment. Do not purchase a stack or assume the former container
   topology is available. Hosted setup remains PENDING until then.
2. Scrape the API and proxy `/metrics`; add `environment` as a target label.
3. Ship JSON logs to Loki and set the dashboards' Loki datasource.
4. Follow the blackbox and PostgreSQL steps above; remove the PENDING notes
   from a rule only when its metric actually exists.
5. Set the real Alertmanager receivers from the secret store.
6. Import both dashboards and run the synthetic smoke
   (`scripts/observability/synthetic-smoke.mjs`) against staging.
7. Keep `bun run check:observability` green in CI for every config change.

## Limits

- The counters are in-process: they reset on restart, so dashboards must use
  `rate`/`increase`, never a raw total.
- There is no latency histogram yet; p95 latency comes from the `http.request`
  log lines, not from Prometheus.
- `/metrics` is unauthenticated like `/version` and exposes counters and build
  info only. If the ingress is public, restrict it there.
- The availability alert measures all HTTP traffic; the SLO's admin-path SLI
  is narrower and is computed from logs (`docs/runbooks/slo.md`).
