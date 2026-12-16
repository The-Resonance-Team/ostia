# Control center MySQL proxy

The data-plane proxy of the control center: a small TCP relay in front of MySQL.
Clients connect to it as if it were the database; it opens one upstream
connection per client and forwards bytes in both directions untouched. The
MySQL handshake and authentication pass through end to end, so the proxy never
sees or stores credentials and needs no MySQL protocol knowledge.

It is a separate process from the API and UI because it needs a long-lived TCP
listener, which serverless platforms cannot hold: it runs on a VM (xiroserver
today, Oracle A1 later), never on Vercel. See
[docs/adr/0007-control-center.md](../../docs/adr/0007-control-center.md).

```
mysql client ──▶ control/proxy (TCP relay) ──▶ MySQL 127.0.0.1:3306
                        │
                        └─ GET /proxy/status ──▶ control API GET /proxy/status ──▶ dashboard card
```

## How it works

- **Relay** (`src/proxy.ts`): `Bun.listen` accepts a client, then `Bun.connect`
  opens the target connection. The client is paused until the target accepts,
  so a MySQL client that speaks first loses nothing. Each direction has a pump
  that queues what the destination socket did not accept and resumes on the
  socket's drain event, with backpressure above 1 MiB of backlog.
- **Metrics** (`src/metrics.ts`): active and total connections, bytes per
  direction (client → MySQL and MySQL → client, cumulative since start), the
  last error, the target, and uptime.
- **Status endpoint** (`src/status.ts`): the proxy serves the metrics itself as
  JSON on `GET /proxy/status` (port `PROXY_METRICS_PORT`, default 3308). The
  control API reads it and re-exposes it as its own `GET /proxy/status`, and the
  dashboard renders the "MySQL proxy" card from that.

The proxy owns the metrics because it is the only process that sees the traffic;
a shared in-process module is impossible across the VM boundary, and a tiny HTTP
endpoint is also usable by curl, a future Prometheus scrape, or the systemd
health check. The API stays a thin pass-through so the UI has one origin to call
and the proxy can move to another host without a UI change.

## Environment

| Variable             | Default          | Meaning                                                         |
| -------------------- | ---------------- | --------------------------------------------------------------- |
| `PROXY_PORT`         | `3307`           | Port MySQL clients connect to (`0` picks a free port).           |
| `PROXY_HOST`         | `127.0.0.1`       | Address the proxy listens on (`0.0.0.0` to accept remote clients). |
| `MYSQL_TARGET`      | `127.0.0.1:3306` | MySQL server to forward to (`host:port`, port defaults to 3306). |
| `PROXY_METRICS_PORT` | `3308`           | Status endpoint port; `off` disables it.                         |
| `PROXY_METRICS_HOST` | `127.0.0.1`       | Address the status endpoint listens on.                            |
| `PROXY_STATUS_TOKEN` | unset           | Shared secret required on the status endpoint (query `token` or `x-proxy-status-token` header); unset leaves it open. |

The control API reads the proxy through `PROXY_STATUS_URL`
(default `http://127.0.0.1:3308/proxy/status`). When the status endpoint is
exposed beyond the host, set `PROXY_STATUS_TOKEN` and include it in that URL,
for example `https://control-proxy.example.com/proxy/status?token=...`.

## Run

```sh
cd control/proxy
bun run start        # bun src/main.ts
bun run dev          # bun --watch src/main.ts
```

Point a MySQL client at it:

```sh
mysql -h 127.0.0.1 -P 3307 -u root -p
curl -s http://127.0.0.1:3308/proxy/status
```

## Checks and tests

```sh
cd control/proxy
bun run check        # format:check + lint + typecheck
bun test             # unit tests + Docker MySQL integration test
```

The integration test (`test/mysql.integration.test.ts`) starts a throwaway
`mysql:8` container with a test password, waits for it to accept connections,
runs `SELECT 1 + 1` through the proxy with the `mysql2` driver, and asserts the
connection counters and non-zero bytes in both directions. It is skipped when
Docker is not available. Clean up a leftover container with
`docker rm -f control-proxy-test-<pid>`.

## VM deployment

Requirements: a VM with Bun (`curl -fsSL https://bun.sh/install | bash`) and a
MySQL server reachable from it (local or another host). Check out the repository
(or copy `control/proxy` plus `packages/tsconfig`) and run `bun install` from the
repository root.

### systemd unit

`/etc/systemd/system/control-proxy.service`:

```ini
[Unit]
Description=Control center MySQL data-plane proxy
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=control
Group=control
WorkingDirectory=/opt/hub/control/proxy
EnvironmentFile=-/etc/control/proxy.env
Environment=PROXY_PORT=3307
Environment=MYSQL_TARGET=127.0.0.1:3306
Environment=PROXY_METRICS_PORT=3308
ExecStart=/home/control/.bun/bin/bun src/main.ts
Restart=always
RestartSec=3s
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=read-only

[Install]
WantedBy=multi-user.target
```

`/etc/control/proxy.env` (mode 0600, owned by `control`) holds deployment
overrides such as a non-default `MYSQL_TARGET`; no secret belongs here, because
the proxy never handles credentials.

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now control-proxy
curl -s http://127.0.0.1:3308/proxy/status
journalctl -u control-proxy -f
```

Bind `PROXY_HOST=127.0.0.1` and reach it over an SSH tunnel or a private
network (Tailscale) unless the MySQL credentials are strong enough to face the
network directly: the proxy forwards whatever the client sends.
