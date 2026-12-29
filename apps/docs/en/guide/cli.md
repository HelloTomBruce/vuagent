# CLI: one command and you're running (`@vuagent/cli`)

> Since 0.7.0: `npm i -g @vuagent/cli` → a single `vuagent` command runs the **harness server + web console** on the same port, with all state under `~/.vuagent`.

## Install and first launch

```bash
npm i -g @vuagent/cli
vuagent
```

The first launch prints the **data paths and their sources**, and opens the browser automatically (auto-disabled in CI / without a TTY):

```
vuagent 0.7.0
  data     /Users/you/.vuagent            (default)
  db       sqlite  /Users/you/.vuagent/harness.db   (default)
  server   http://127.0.0.1:6880
  console  http://127.0.0.1:6880/console   (package)
  hint     no model credentials detected: set OPENAI_API_KEY / ANTHROPIC_API_KEY,
           or add a provider in console → Settings
```

Two ways to provide model credentials: environment variables (`OPENAI_API_KEY` / `ANTHROPIC_API_KEY`), or configure them in the console's "Settings → Models & API" (persisted to the database). Since 0.8.0 there are 24 built-in provider presets (vendor-required request headers are injected automatically based on the endpoint domain), and the panel supports pulling model lists from providers and one-click connectivity tests — see [Built-in providers & request-header rules](/en/guide/providers).

## Data directory (single source of truth)

| Priority | Source | Notes |
|---|---|---|
| 1 | `--data-dir <path>` | Explicit directory |
| 2 | `VUAGENT_HOME` | CI / containers / shared volumes |
| 3 | Platform default | macOS/Linux `~/.vuagent`; Windows `%LOCALAPPDATA%\vuagent` |
| 4 | `--db <path>` / `DB_PATH` | **Overrides only the DB file**; everything else is still derived as above (`":memory:"` = pure in-memory trial run) |

```
~/.vuagent/
├── harness.db (+ -wal / -shm)     All state (sessions/approvals/costs/config)
├── config/model-pricing.json      Pricing table (absent = record usage, not money)
├── logs/  exports/  run/  tmp/
```

`vuagent paths` prints every path **and its source** at any time (`flag` / `env:VUAGENT_HOME` / `default`), eliminating "I configured it but it didn't take effect".

Boundary: `~/.vuagent` only holds sessions and configuration; **files modified by the Agent always live under your workspace directory**.

## Single-instance semantics

Only one instance may run per data directory at a time (dual SQLite writers would corrupt sessions/costs/approvals). A second launch is **refused by default**:

```
✗ An instance is already running on this data directory: pid 12345, port 6880, data dir /Users/you/.vuagent
  Reuse:    open http://127.0.0.1:6880/console
  Separate: vuagent --data-dir ~/.vuagent-alt
  Cleanup:  vuagent doctor --fix-lock   (only after confirming the process is dead)
```

Exit code `3` (script-detectable). `VUAGENT_ALLOW_SHARED=1` is for tests / the Redis distributed form only — you own the dual-write risk.

## Common options

| Option | Effect |
|---|---|
| `--port <n>` | Port (default 6880; `0` = random, prints the actual value) |
| `--host <host>` | Bind address (default 127.0.0.1; binding externally **requires** `VUAGENT_TOKEN`) |
| `--workspace <path>` | Ensures a workspace rooted at that path exists (headless — skips the "pick a folder" prompt) |
| `--console-dir <p>` | Custom console static assets (point to `apps/console/dist` during development) |
| `--open` / `--no-open` | Whether to open the browser automatically |

## Ops commands

```bash
vuagent doctor [--fix-lock] [--json]   # Health check: DB integrity/size, WAL threshold,
                                       # largest turn row, top sessions, lock, port,
                                       # credentials, console assets
vuagent sandbox status [--json]        # Sandbox check: on/off (env > DB setting > default),
                                       # platform support, system sandbox self-check
                                       # (availability / nesting)
vuagent backup [--out <path>]         # Safe snapshot via VACUUM INTO (works mid-write) → exports/
vuagent export [--out <file>]         # Logical export (schemaVersion JSON, inspectable/portable)
vuagent import <file> [--strategy skip|overwrite]
vuagent migrate --from <db>           # Old scattered DB (CWD-era ./.vuagent/harness.db) → current directory
vuagent migrate --checkpoints [--dry-run] [--vacuum]
                                      # 0.6.x data row-split migration: inline snapshots → separate collection
vuagent prune --older-than 30d [--keep <id>…] [--vacuum] [--dry-run]
                                      # Explicit cleanup (turns are all kept by default — no automatic retention)
```

**Backups must not use `cp`**: the WAL contains pages not yet flushed to disk, so copying the main DB yields an inconsistent snapshot — `vuagent backup` uses `VACUUM INTO` (which also compacts; measured 121 MB → 51.6 MB).

## The envoy subcommand

```bash
vuagent envoy run --spec <file> [--data-dir <path>] [--json]
```

`envoy` is intercepted ahead of the service-start arguments with its own self-contained parameter surface: it reads a mission envelope, launches a headless harness subprocess to run the task, and **the exit code carries the mission semantics** (0=completed / 1=failed / 2=budget_exhausted / 3=approval_denied / 4=invalid_spec / 130=cancelled); the last stdout line is a single-line JSON `EnvoyReport`. For the envelope contract, permission tiers, budget soft landing, and orchestration tools, see [Envoy: headless mission executor](/en/server/envoy).

**Recommended after upgrading to 0.7**:

```bash
vuagent doctor                       # Check whether the largest turn row is > 3MB (a 0.6 data trait)
vuagent migrate --checkpoints --dry-run
vuagent migrate --checkpoints --vacuum
```

## Relationship to running the server directly

`@vuagent/server` can still be used standalone as a library / service (containerized, clustered, Redis form). The CLI just wraps it: an explicit `dbPath`, managed console static assets, plus a single-instance lock and data-directory conventions. The data formats of both paths are fully identical — a DB created by the CLI can be opened directly by the server, and vice versa.

## FAQ

| Symptom | Fix |
|---|---|
| `✗ port 6880 is already in use` | `vuagent --port 0`, or check the occupant with `vuagent doctor` |
| `node:sqlite` unavailable / experimental warning | Requires Node ≥ 22.13 (declared in `engines`); the warning itself does not affect operation |
| Installed `vuagent` but command not found | Check that npm's global bin is on `PATH` (`npm prefix -g`) |
| Page opens to 404 / blank screen | Use `vuagent doctor` to inspect console assets and `/api/health` |
