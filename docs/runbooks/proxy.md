# MySQL data-plane proxy runbook

The proxy is a small TCP relay in front of MySQL. Clients connect to it as if
it were the database; it opens one upstream connection per client and forwards
bytes untouched, so the MySQL handshake and authentication pass end to end and
the proxy never sees or stores credentials.

It is its own deployment because it needs a long-lived TCP listener. The API,
web and worker do not hold one; the proxy runs as a separate process or
container, in the same private network as MySQL, and is never
exposed on a public interface.

**Hosting status:** [ADR 0023](../adr/0023-free-only-hosting.md) supersedes
the paid container topology from ADR 0019. A free private TCP hosting path is
not verified. The configurations below describe the proxy's network contract,
not permission to provision a paid host or proof that staging runs this proxy.

## Topology

```
MySQL client ── private network ──▶ proxy :3307 ── private network ──▶ MySQL :3306
                                      │
                                      └─ status :3308 (token) ◀── API ──▶ dashboard card
```

- **Data plane**: client → proxy → MySQL. The client authenticates to MySQL
  through the relay; the proxy handles no credentials.
- **Status plane**: the proxy serves JSON status and health on its own HTTP
  listener. The API reads it with the deployment token and re-exposes one
  Workspace-scoped view at `GET /proxy/status`; the dashboard renders the
  "MySQL proxy" card from that. The browser never sees the proxy token.
- The status listener reports live connection counts and byte totals, so it is
  private even when authenticated.

## Network configuration

### Private path to MySQL

The proxy must reach MySQL without crossing the public internet:

- **Same private network** (when verified for the selected free target): use the MySQL private
  address as `MYSQL_TARGET`, for example `mysql.internal:3306` behind the
  platform's private DNS. Do not use a public endpoint.
- **VPC / WireGuard / Tailscale**: join the proxy host to the same private
  network as MySQL, then point `MYSQL_TARGET` at the private address or
  MagicDNS name. Bind the proxy listener to the private interface address, not
  a public one.
- **Operator access from a workstation**: keep `PROXY_HOST=127.0.0.1` and use
  an SSH tunnel instead of exposing the port:
  `ssh -N -L 3307:127.0.0.1:3307 <proxy-host>`.

The proxy listener (`PROXY_HOST:PROXY_PORT`) must never be reachable from the
public internet. The MySQL credentials are the client's; the proxy only
forwards whatever the client sends, so an open listener is an open door.

### Status reachability

| Where the API runs                  | Configuration                                                                                                                                       |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Same host as the proxy              | `PROXY_METRICS_HOST=127.0.0.1`; a token is optional on loopback, but set one anyway for defense in depth                                            |
| Another host in the private network | Bind the status listener to the private interface (`PROXY_METRICS_HOST=0.0.0.0` inside the private network) and **always** set `PROXY_STATUS_TOKEN` |

`parseConfig` refuses a non-loopback status bind without a token. Generate the
token on the host, for example `openssl rand -hex 32`, and give the same value
to the API (`PROXY_STATUS_TOKEN`) through its secret store. Never commit it.

## Configuration

| Variable                   | Default          | Meaning                                                             |
| -------------------------- | ---------------- | ------------------------------------------------------------------- |
| `PROXY_PORT`               | `3307`           | Port MySQL clients connect to (`0` picks a free port).              |
| `PROXY_HOST`               | `127.0.0.1`      | Address the data listener binds to.                                 |
| `MYSQL_TARGET`             | `127.0.0.1:3306` | MySQL `host:port`; a bare host keeps 3306.                          |
| `PROXY_CONNECT_TIMEOUT_MS` | `5000`           | Upstream connect timeout; `off` waits forever.                      |
| `PROXY_METRICS_PORT`       | `3308`           | Status/health port; `off` disables the listener.                    |
| `PROXY_METRICS_HOST`       | `127.0.0.1`      | Status listener address.                                            |
| `PROXY_STATUS_TOKEN`       | unset            | Required off loopback; sent as `x-proxy-status-token` or `?token=`. |

Host-side values live in `/etc/ostia/proxy.env` (mode 0600, owner of the
service user), never in the repository. The checked-in example is
`apps/proxy/deploy/proxy.env.example` with fake values only.

## Deploy

### systemd

Install the checkout (or a release directory) at `/opt/ostia/apps/proxy` with
`packages/tsconfig` next to it, run `bun install` once from the repository
root, and copy `deploy/ostia-proxy.service` to
`/etc/systemd/system/ostia-proxy.service`.

```sh
sudo install -d -m 0750 -o ostia -g ostia /etc/ostia
sudo install -m 0600 -o ostia -g ostia deploy/proxy.env.example /etc/ostia/proxy.env
# edit /etc/ostia/proxy.env: private MYSQL_TARGET, bind addresses, generated token
sudo systemctl daemon-reload
sudo systemctl enable --now ostia-proxy
```

### Container platform

On a container platform, run the same command (`bun src/main.ts`) from the
`apps/proxy` working directory with the environment above. Set the health
check to the status listener (with the token header) and keep the data port on
the private network only. The proxy needs no database driver at runtime, so
the runtime image only needs Bun and `src/`.

## Health and status

```sh
TOKEN=$(sudo sed -n 's/^PROXY_STATUS_TOKEN=//p' /etc/ostia/proxy.env)
curl -fsS -H "x-proxy-status-token: $TOKEN" http://127.0.0.1:3308/health
curl -fsS -H "x-proxy-status-token: $TOKEN" 'http://127.0.0.1:3308/proxy/status?probe=1'
```

- `/health` answers `{ status: "ok", uptimeSeconds }` when the process is up.
- `/proxy/status` adds connection, byte and last-error counters; `?probe=1`
  also opens a short TCP connection to MySQL and reports `upstream.reachable`.
- `401` means the token is missing or wrong.
- `upstream.reachable=false` means the proxy cannot open a TCP connection to
  `MYSQL_TARGET`: check the private network path, MySQL listener and firewall.

The dashboard card shows the same counters through the API. An empty card
("Offline") means the API could not read the proxy status, not that MySQL is
down; `/proxy/status?probe=1` distinguishes the two.

## Restart and rollback

```sh
sudo systemctl restart ostia-proxy
curl -fsS -H "x-proxy-status-token: $TOKEN" http://127.0.0.1:3308/health
mysql -h 127.0.0.1 -P 3307 -u <user> -p -e 'SELECT 1'
```

Restarting the proxy drops every in-flight MySQL connection; clients see their
socket close and reconnect. Counters reset with the process. Rollback is
restarting the previous release directory (the service unit points at a stable
path or symlink).

## Troubleshooting

| Symptom                                     | Likely cause                                          | Check                                                      |
| ------------------------------------------- | ----------------------------------------------------- | ---------------------------------------------------------- |
| Client connection closes immediately        | MySQL unreachable or refusing                         | `/proxy/status?probe=1`; `MYSQL_TARGET`; private DNS       |
| `upstream connect timed out` in `lastError` | Wrong target or blocked network path                  | Firewall/security group, route, `PROXY_CONNECT_TIMEOUT_MS` |
| Dashboard card Offline, proxy healthy       | API cannot reach the status listener or token differs | `PROXY_STATUS_URL` on the API, token on both sides         |
| `401` from the status listener              | Missing or wrong token                                | Compare API and proxy values in their secret stores        |
| Status works locally, not from the API host | Status bound to loopback                              | Bind the private interface and keep the token              |

## Tests

```sh
cd apps/proxy
bun run check                                              # lint + typecheck
bun test test/proxy.test.ts test/lifecycle.test.ts           # relay, timeout, cleanup, restart, status auth
bun test test/mysql.integration.test.ts                      # real MySQL over TCP (needs Docker)
```

The MySQL integration test starts a throwaway `mysql:8` container, runs
`SELECT 1 + 1` through the proxy with the `mysql2` driver, and asserts the
counters and non-zero bytes in both directions. It is skipped when Docker is
unavailable.
