# Deployment & Production Operations

> `@vuagent/server` is a production-oriented Node.js server: fast to start, with no daemon pollution in its architecture, ready to integrate into modern container orchestration and cloud-native infrastructure at minimal cost.

---

## Quick start

::: code-group

```bash [Dev mode (hot reload)]
pnpm --filter @vuagent/server dev
# listens on http://localhost:6880 by default
```

```bash [Production direct-run mode]
# run the entry directly via tsx (no tedious build step, designed for modern containerization)
pnpm --filter @vuagent/server start
```

:::

> [!NOTE] Keyless self-healing sandbox
> The first server startup requires no real model API key. A built-in keyless sandbox demo branch automatically generates mock plans, code diffs, and terminal execution streams, so you can verify end-to-end frontend–backend connectivity first in a local or intranet environment.

---

## Core environment variables

Create a `.env` in the server root or inject environment variables in the container:

```ini
# ── Port & binding (0.7.0 truth table: these variable names match the code one-to-one) ──
PORT=6880
# Binding gate: defaults to 127.0.0.1 (loopback); binding externally requires
# VUAGENT_TOKEN to be set as well, otherwise startup is refused
# (explicit opt-out: VUAGENT_ALLOW_UNSAFE_NETWORK=1, isolated networks only)
VUAGENT_HOST=0.0.0.0
VUAGENT_TOKEN=my_production_secure_token

# ── Storage (SQLite single-node / Redis distributed) ──
# Database file; derived from the data directory in CLI form (~/.vuagent/harness.db);
# set it explicitly when running the server directly. ":memory:" = pure in-memory trial run
DB_PATH=./data/vuagent.db
# Setting this enables Redis form (multi-replica shared entities + cross-replica turn leases);
# no STORAGE_DRIVER switch needed
REDIS_URL=redis://:password@10.0.0.8:6379/0
# Multi-replica instance identifier (defaults to hostname), used for lease ownership and startup sweeps
VUAGENT_INSTANCE_ID=replica-1

# ── Model defaults (optional; can also be configured online in console "Settings → Providers" and persisted) ──
OPENAI_API_KEY=sk-xxxxxx
OPENAI_BASE_URL=https://api.deepseek.com/v1
ANTHROPIC_API_KEY=sk-ant-xxxxxx

# ── Ops & security switches (as needed) ──
LOG_LEVEL=info                          # error | warn | info | debug
VUAGENT_ALLOW_PRIVATE_FETCH=1           # allow web tools to reach intranet addresses (denied by default)
VUAGENT_BASH_ENV_POLICY=allowlist       # bash subprocess environment policy
# Command sandbox (opt-in, macOS system sandbox / Windows account sandbox; semantics in "Permissions & HITL")
VUAGENT_SANDBOX_PROVIDER=seatbelt          # direct (default, run unwrapped) | seatbelt | windows-account
VUAGENT_SANDBOX_NETWORK_PROFILE=allowlist  # allowlist (default, hosts below only) | open
VUAGENT_SANDBOX_NETWORK_HOSTS=registry.npmjs.org:443,github.com:443  # comma-separated host:port; empty = no network
VUAGENT_SANDBOX_EXTRA_READ_PATHS=~/.nvm,~/.cargo  # readable, not writable, inside the sandbox
```

| Variable | Description |
|---|---|
| `VUAGENT_USER_AGENT` | Override the entire `User-Agent` string for all provider requests (used when a gateway allows by UA whitelist) |
| `VUAGENT_USER_AGENT_SUFFIX` | Append a product suffix after the default `vuagent/<version> (+repo)` |
| `VUAGENT_CHECKPOINT_STORE=inline` | Fall back to inline checkpoint storage (removed in 0.8.0) |

| Old name (no effect) | Real name (effective) |
|---|---|
| `HOST` | `VUAGENT_HOST` |
| `SQLITE_DB_PATH` | `DB_PATH` |
| `STORAGE_DRIVER=redis` | `REDIS_URL` (setting it enables Redis form) |
| `AUTH_BEARER_TOKEN` | `VUAGENT_TOKEN` |
| `DEFAULT_PROVIDER` / `DEFAULT_MODEL` / `DEFAULT_API_KEY` / `DEFAULT_BASE_URL` | `OPENAI_API_KEY` / `OPENAI_BASE_URL`, or configure in console "Settings → Providers" |

::: warning Deprecated variables in 0.6.x and earlier docs
`SQLITE_DB_PATH`, `STORAGE_DRIVER`, `AUTH_BEARER_TOKEN`, `DEFAULT_PROVIDER`, `DEFAULT_MODEL`, `DEFAULT_API_KEY`, `DEFAULT_BASE_URL`, `HOST` are **never read by the code** (old doc drift). Use `DB_PATH` / `REDIS_URL` / `VUAGENT_TOKEN` / `OPENAI_*` / `ANTHROPIC_API_KEY` / `VUAGENT_HOST` per the table above.
:::

---

## Storage modes: SQLite vs Redis

| Mode | Best for | Advantages | Caveats |
| :--- | :--- | :--- | :--- |
| **SQLite (default)** | Single-node deployment, dev environments, small-to-mid internal systems | Zero ops dependencies, works out of the box, single-file portable backups | Single instance only; not suitable for multi-Pod load balancing |
| **Redis** | Enterprise HA clusters, cloud-native multi-instance deployment | Distributed Pub/Sub event broadcast, shared session locks and replay buffers | Requires an external highly available Redis service |

---

## Docker containerized deployment

### 1. Write the Dockerfile

```dockerfile
FROM node:20-alpine AS runner
WORKDIR /app

# install pnpm
RUN npm install -g pnpm

# copy dependency manifests and install
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/ ./packages/
RUN pnpm install --frozen-lockfile

ENV NODE_ENV=production
ENV PORT=6880
EXPOSE 6880

CMD ["pnpm", "--filter", "@vuagent/server", "start"]
```

### 2. Write docker-compose.yml

```yaml
version: "3.8"

services:
  vuagent-server:
    build: .
    ports:
      - "6880:6880"
    environment:
      - PORT=6880
      - VUAGENT_HOST=0.0.0.0
      - VUAGENT_TOKEN=${VUAGENT_TOKEN:?required for external binding}   # startup refused when unset
      - DB_PATH=/data/harness.db
      - LOG_LEVEL=info
    volumes:
      - vuagent_data:/data
    restart: always

volumes:
  vuagent_data:
```

---

## Health checks & observability

* **Health check endpoint**: `GET /health`, returns `200 OK {"status":"ok","uptime":1283}`, for K8s liveness / readiness probes;
* **Model discovery & probing**: `GET /api/settings/providers/:id/models/discover`, to verify whether a given model provider's endpoint and credentials are valid;
* **Dual-track observability**:
  * **Ops side**: standard structured stdout JSON logs, easy to pipe into ELK, Prometheus / Grafana, or a cloud vendor's log system;
  * **User side**: broadcasts `traj` (trajectory) and `usage` (token watermark) events to the frontend, which renders a live progress ledger directly.
