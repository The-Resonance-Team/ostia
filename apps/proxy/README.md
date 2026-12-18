# MySQL data-plane proxy

The data-plane proxy of Ostia: a small TCP relay in front of MySQL. Clients
connect to it as if it were the database; it opens one upstream connection per
client and forwards bytes in both directions untouched. The MySQL handshake and
authentication pass through end to end, so the proxy never sees or stores
credentials and needs no MySQL protocol knowledge.

It is a separate deployment from the API and web app because it needs a
long-lived TCP listener, which serverless platforms cannot hold. It runs as its
own process or container in the same private network as MySQL (ADR 0019), never
on the public internet. See [docs/adr/0007-control-center.md](../../docs/adr/0007-control-center.md)
for the control-plane/data-plane split and [docs/runbooks/proxy.md](../../docs/runbooks/proxy.md)
for network, deployment and operations.

```
mysql client ──▶ proxy :3307 (TCP relay) ──▶ MySQL :3306 (private network)
                     │
                     └─ GET /proxy/status :3308 ──▶ API GET /proxy/status ──▶ dashboard card
```

## How it works

- **Relay** (`src/proxy.ts`): `Bun.listen` accepts a client, then a connect to
  the target opens the upstream side. The client is paused until the target
  accepts, so a MySQL client that speaks first loses nothing. Each direction
  has a pump that queues what the destination did not accept and resumes on
  drain, with backpressure above 1 MiB of backlog. An upstream connect that
  takes longer than `PROXY_CONNECT_TIMEOUT_MS` fails the relay with a clear
  error instead of hanging forever.
- **Metrics** (`src/metrics.ts`): active and total connections, bytes per
  direction, the last error, the target and uptime.
- **Status/health** (`src/status.ts`): `GET /proxy/status` serves the metrics
  as JSON and `GET /health` a liveness answer, both on `PROXY_METRICS_PORT`
  (default 3308) and both requiring `PROXY_STATUS_TOKEN` when it is set. The
  API reads the status with the deployment token and re-exposes a
  Workspace-authenticated view; the dashboard renders the "MySQL proxy" card
  from it. The browser never sees the proxy token.

The proxy owns the metrics because it is the only process that sees the
traffic; a shared in-process module is impossible across hosts, and a tiny HTTP
endpoint is also usable by curl, a Prometheus scrape or an orchestrator health
check. The API stays a thin pass-through so the UI has one origin to call and
the proxy can move to another host without a UI change.

## Environment

| Variable                   | Default          | Meaning                                                 |
| -------------------------- | ---------------- | ------------------------------------------------------- |
| `PROXY_PORT`               | `3307`           | Port MySQL clients connect to (`0` picks a free port).  |
| `PROXY_HOST`               | `127.0.0.1`      | Address the proxy listens on.                           |
| `MYSQL_TARGET`             | `127.0.0.1:3306` | MySQL server to forward to (`host:port`).               |
| `PROXY_CONNECT_TIMEOUT_MS` | `5000`           | Upstream connect timeout; `off` disables it.            |
| `PROXY_METRICS_PORT`       | `3308`           | Status/health port; `off` disables the listener.        |
| `PROXY_METRICS_HOST`       | `127.0.0.1`      | Status/health listener address.                         |
| `PROXY_STATUS_TOKEN`       | unset            | Shared secret for status/health; required off loopback. |

The API reads the proxy through `PROXY_STATUS_URL` (default
`http://127.0.0.1:3308/proxy/status`) and authenticates with the same
`PROXY_STATUS_TOKEN`.

## Run

```sh
bun run start        # bun src/main.ts
bun run dev          # bun --watch src/main.ts
```

Point a MySQL client at it:

```sh
mysql -h 127.0.0.1 -P 3307 -u root -p
curl -s -H "x-proxy-status-token: $PROXY_STATUS_TOKEN" http://127.0.0.1:3308/proxy/status
```

## Checks and tests

```sh
bun run check        # lint + typecheck
bun test test/proxy.test.ts test/lifecycle.test.ts
bun test test/mysql.integration.test.ts   # needs Docker
```

`test/mysql.integration.test.ts` starts a throwaway `mysql:8` container, runs
`SELECT 1 + 1` through the proxy with the `mysql2` driver, and asserts the
connection counters and non-zero bytes in both directions. It is skipped when
Docker is not available. Clean up a leftover container with
`docker rm -f ostia-proxy-test-<pid>`.

## Deployment

`deploy/ostia-proxy.service` is a systemd unit and `deploy/proxy.env.example`
the host environment template (fake values only). Network layout, tunnel
options, credential handling, restart and troubleshooting live in
[docs/runbooks/proxy.md](../../docs/runbooks/proxy.md).
