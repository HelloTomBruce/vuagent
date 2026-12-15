/**
 * CLI 英文文案目录。
 *
 * 键集合必须与 zh-CN.ts 完全一致（`Record<CliMessageKey, string>` 类型层强制，
 * 新增/改名 zh 键而未同步本文件时 typecheck 直接报错）。值不含中文（en-US 是
 * 对外语言；i18n-plan §4 的「en 值不含中文字符」由键对齐 + 目录值自然保证）。
 */
import type { CliMessageKey } from "./zh-CN.js";

export const cliEnUS: Record<CliMessageKey, string> = {
  // ---------------------------------------------------------------- main.ts
  "c.main.help": `vuagent {version} — start the harness server + console with one command

Usage:
  vuagent [start] [options]  Start the server (default command)
  vuagent paths              Print resolved data paths (with source)
  vuagent doctor [--fix-lock] [--json]
                             Health-check the data directory: DB integrity/size, WAL
                             threshold, largest turn rows and top sessions (W2 metrics),
                             lock, port, credentials, console assets
  vuagent sandbox status [--json]
                             Sandbox availability check: enabled or not, platform
                             support, system sandbox self-check result
  vuagent backup [--out <path>] [--json]
                             Safe snapshot via VACUUM INTO (safe during writes) → exports/,
                             with self-verified integrity
  vuagent export [--out <path>] [--json]
                             Logical export (schemaVersion JSON; human-inspectable, cross-machine)
  vuagent import <file> [--strategy skip|overwrite] [--json]
                             Re-import an export file (skip = default on conflict / overwrite)
  vuagent migrate --from <db> [--dry-run] [--overwrite]
                             Legacy scattered DBs (CWD-era .vuagent/harness.db) → current data directory
  vuagent migrate --checkpoints [--dry-run] [--no-backup] [--vacuum] [--session <id>]
                             W2 row-split migration: legacy inline turn snapshots → session_checkpoints
                             (forced backup first; turns with empty content are materialized from
                             the last snapshot)
  vuagent prune --older-than <dur> [--keep <id>…] [--vacuum] [--dry-run] [--json]
                             Explicit cleanup (scope required): cascade-delete session/turn/
                             checkpoint rows + cost ledger; --vacuum also compacts the DB file
  vuagent --version          Print version
  vuagent --help             Show this help

Options:
  --port <n>          Listen port (default 6880; 0 = random free port, printed after start)
  --host <host>       Bind address (default 127.0.0.1; non-loopback requires VUAGENT_TOKEN)
  --data-dir <path>   Data directory (default ~/.vuagent; also VUAGENT_HOME)
  --db <path>         Override only the SQLite DB file location (":memory:" = in-memory trial)
  --console-dir <p>   Console static assets directory (bundled by default; dev: apps/playground/dist)
  --workspace <path>  Ensure a workspace rooted at this path exists (no folder picker in headless)
  --open / --no-open  Open the browser after start (default on; off for CI / no TTY)
  --lang <zh|en>      Output language (default zh; also VUAGENT_LANG)

Environment:
  VUAGENT_HOME / DB_PATH / VUAGENT_CONSOLE_DIR / VUAGENT_TOKEN / VUAGENT_ALLOW_SHARED
`,
  "c.main.errFlagMissingValue": "Missing value for option {flag}",
  "c.main.errStrategyInvalid": "--strategy only supports skip | overwrite (got {value})",
  "c.main.errUnknownFlag": "Unknown option {flag}",
  "c.main.errUnknownCommand": "Unknown command {command}",
  "c.main.errImportNeedsFile": "import requires an input file: vuagent import <file>",
  "c.main.errPortInvalid": "Invalid --port: {port}",
  "c.main.errLangInvalid": "--lang only supports zh | en (got {value})",
  "c.main.errStartupFailed": "✗ Startup failed: {message}",
  "c.main.errLockHeld": "✗ An instance is already running on this data directory: pid {pid}, port {port}, data dir {dataDir}",
  "c.main.lockHeldReuse": "  Reuse: open http://{host}:{port}/console",
  "c.main.lockHeldAlt": "  Start elsewhere: vuagent --data-dir ~/.vuagent-alt",
  "c.main.lockHeldClear": "  Clear stale lock: vuagent doctor --fix-lock   (only once the holder process is confirmed dead)",
  "c.main.errLockAcquireFailed": "✗ Failed to acquire lock: {error}",
  "c.main.shutdownSignal": "\n[vuagent] Received {signal}: stopped accepting new requests, draining in-flight turns (up to 20s)...",
  "c.main.errPortInUse": "✗ Port {port} is already in use — an instance may be running; change it with --port, or run vuagent doctor first",
  "c.main.errListenFailed": "✗ Failed to listen: {message}",
  "c.main.bannerConsoleMissing": "  console  (console assets not found, API-only; use --console-dir or install @vuagent/console)",
  "c.main.bannerNoCredentials": "  hint     No model credentials detected: set OPENAI_API_KEY / ANTHROPIC_API_KEY, or add a provider in console → Settings",

  // ---------------------------------------------------------- commands/doctor.ts
  "c.doctor.sqliteOk": "Available (SQLite {version}, node {node})",
  "c.doctor.sqliteUnavailable": "Unavailable: {message}",
  "c.doctor.sqliteUpgradeHint": "Upgrade to Node ≥ 22.13 (or 23.4+)",
  "c.doctor.dataDirMissing": "Missing: {path} ({source})",
  "c.doctor.dataDirAutoCreateHint": "Created automatically on first vuagent start",
  "c.doctor.dataDirPermsTooWide": "Permissions too wide: {path} ({mode})",
  "c.doctor.dataDirPermsHint": "chmod 700 recommended (doctor never changes user-dir permissions itself)",
  "c.doctor.dataDirOk0700": "{path} (0700)",
  "c.doctor.dbInMemory": "In-memory DB (--db :memory:) — wiped on restart, not persisted",
  "c.doctor.dbMissing": "DB not found: {path}",
  "c.doctor.dbOk": "{path} ({size}, integrity ok)",
  "c.doctor.dbIntegrityBad": "Integrity check failed: {result}",
  "c.doctor.dbIntegrityHint": "Restore from the latest backup, or contact the maintainer",
  "c.doctor.topSession": "Largest session {sessionId}…: {bytes} / {turns} turns (largest single turn row {maxTurn})",
  "c.doctor.topSessionHint": "Shrink: vuagent prune --older-than 30d --vacuum",
  "c.doctor.turnRowLarge": "Largest single turn row {size} (>3MB usually means pre-split legacy data)",
  "c.doctor.turnRowHint": "Migrate: vuagent migrate --checkpoints --dry-run",
  "c.doctor.ruleApplied": "Injected {rules}",
  "c.doctor.ruleSkipped": "Pending context {rules}",
  "c.doctor.ruleJoin": "; ",
  "c.doctor.ruleRow": "{name} → {detail}",
  "c.doctor.unnamedProvider": "(unnamed)",
  "c.doctor.providerRuleNote": "{name}: {note}",
  "c.doctor.providerRulesSummary": "{count} providers matched domain rules: {rows}",
  "c.doctor.providerRulesMore": " ({count} in total)",
  "c.doctor.dbOpenFailed": "Failed to open: {message}",
  "c.doctor.walLarge": "WAL {size} (>32MB)",
  "c.doctor.walHint": "Run vuagent backup (also checkpoints and reclaims space)",
  "c.doctor.lockCleared": "Stale lock cleared",
  "c.doctor.lockNothingToClear": "No lock to clear (--fix-lock was a no-op)",
  "c.doctor.lockHeld": "Held: pid {pid} (port {port}, version {version})",
  "c.doctor.lockHeldHint": "Once the process is confirmed dead, clear it: vuagent doctor --fix-lock",
  "c.doctor.lockStale": "Stale lock (holder process dead or file corrupted)",
  "c.doctor.lockStaleHint": "Clear it: vuagent doctor --fix-lock",
  "c.doctor.lockNone": "No lock",
  "c.doctor.portBusy": "Port {port} already in use",
  "c.doctor.portBusyHint": "Change port: vuagent --port 0 (random); or investigate the occupant",
  "c.doctor.portFree": "{port} available",
  "c.doctor.credentialsOk": "Environment contains model credentials (OPENAI/ANTHROPIC)",
  "c.doctor.credentialsMissing": "OPENAI_API_KEY / ANTHROPIC_API_KEY not detected",
  "c.doctor.credentialsHint": "Set them and restart; or add a provider in console → Settings (stored in the DB)",
  "c.doctor.consoleOk": "{path} ({source})",
  "c.doctor.consoleMissing": "Console static assets not found (API-only)",
  "c.doctor.consoleHint": "Install @vuagent/console (bundled with the @vuagent/cli dependency); dev: --console-dir apps/playground/dist",
  "c.doctor.mcpNone": "No MCP config (mcp.json missing or empty — MCP disabled)",
  "c.doctor.mcpSummary": "mcp.json: {enabled} enabled{extra} ({names}); connection status shows up in server logs at runtime",
  "c.doctor.mcpDisabledPart": " / {count} disabled",
  "c.doctor.mcpParseFailed": "Failed to parse mcp.json: {message}",
  "c.doctor.mcpParseHint": "Fix the JSON syntax or move the file away for now (the server skips MCP init)",
  "c.doctor.reportHasError": "\n✗ Some checks failed (error)",
  // ⑪ sandbox check (M2 / sandbox-hardfloor-plan §5.3)
  "c.doctor.sandboxNonDarwin": "Non-macOS ({platform}) — no system-level sandbox available; dangerous commands still require human approval and secret env vars are still stripped",
  "c.doctor.sandboxSeatbeltEnabled": "Sandbox enabled, self-check passed (available, not nested)",
  "c.doctor.sandboxSeatbeltAvailable": "System sandbox available (currently off; self-check passed)",
  "c.doctor.sandboxEnableHint": "Enable it: Settings → Tools → Bash sandbox",
  "c.doctor.sandboxProbeFailed": "Sandbox enabled but self-check failed: {reason} (every bash call will be refused rather than run unsandboxed)",
  "c.doctor.sandboxProbeDegraded": "System sandbox self-check failed (unavailable or nested environment); unaffected while the sandbox is off",
  "c.doctor.sandboxWinEnabled": "Windows account sandbox enabled, self-check passed (account provisioned, credential decryptable)",
  "c.doctor.sandboxWinAvailable": "Windows account sandbox available (account provisioned, currently off)",
  "c.doctor.sandboxWinProbeFailed": "Windows account sandbox enabled but self-check failed: {reason} (every bash call will be refused rather than run unsandboxed)",
  "c.doctor.sandboxWinProbeDegraded": "Windows sandbox account not provisioned or credential undecryptable; unaffected while the sandbox is off (provisioning requires running elevated as the service account)",
  "c.doctor.reportNoError": "\n✓ No error items (warnings are advisory)",

  // ---------------------------------------------------------- commands/sandbox-status.ts
  // Sandbox status (sandbox-hardfloor-plan §5.4): user-facing wording, no milestone codes
  "c.sandbox.title": "Bash sandbox status",
  "c.sandbox.labelOn": "on",
  "c.sandbox.labelOff": "off",
  "c.sandbox.state": "  State: {label}",
  "c.sandbox.impl": "  Mechanism: macOS system sandbox ({provider})",
  "c.sandbox.implWindows": "  Mechanism: Windows account sandbox ({provider}, low-privilege account file wall; network is proxy-based soft constraint)",
  "c.sandbox.sourceEnv": "  Source: environment variable VUAGENT_SANDBOX_PROVIDER",
  "c.sandbox.sourceDefault": "  Source: default setting (change under Settings → Security → Bash sandbox)",
  "c.sandbox.sourceDb": "  Source: Settings page (saved in the local database)",
  "c.sandbox.platformUnsupported": "  ⚠ The system sandbox is unsupported on {platform} — if enabled, every bash call will be refused (never run unsandboxed)",
  "c.sandbox.probeOk": "  Self-check: ✓ system sandbox available (not nested)",
  "c.sandbox.probeFail": "  Self-check: ✗ {reason}",
  "c.sandbox.directHint": "  Sandbox is off: commands can reach any file and network (secret env vars are still stripped and dangerous commands still require human approval)",
  "c.sandbox.styleDenyDefault": "  Wall style: full wall (no writes outside workspace; credential dirs unreadable; network per allowlist; env sanitized)",
  "c.sandbox.styleAllowDeny": "  Wall style: write-isolation (macOS 27+) — only guarantees no writes outside the workspace; reads and network are not OS-restricted, and the network allowlist does not apply in this style",
  "c.sandbox.darwinEnableHint": "  Tip: once enabled, commands run inside the macOS system sandbox; on macOS 27+ a write-isolation style is auto-selected (only guarantees no writes outside the workspace), older systems get the full wall (~/.ssh etc. unreadable) — see `vuagent sandbox status`",
  "c.sandbox.winEnableHint": "  Tip: with the Windows account sandbox enabled, commands run as a low-privilege account and cannot reach sensitive directories such as ~/.ssh (network is a proxy-based soft constraint)",
  "c.sandbox.platformNote": "  No system-level sandbox on this platform; dangerous commands still require human approval and secret env vars are still stripped",

  // ---------------------------------------------------------- commands/backup.ts
  "c.backup.errDbMissing": "✗ DB not found: {path} (run vuagent start first)",
  "c.backup.errIntegrity": "✗ Backup integrity check failed: {integrity} (artifact {out})",
  "c.backup.done": "✓ Backup complete: {out}",
  "c.backup.summary": "  source {source} + WAL {wal} → artifact {out} ({rows} rows, integrity ok)",
  "c.backup.restoreHint": "  Restore: stop the server, copy the artifact back over {path} (back up the current file first)",

  // ---------------------------------------------------------- commands/export-import.ts (export)
  "c.export.errDbMissing": "✗ DB not found: {path} (run vuagent start first)",
  "c.export.done": "✓ Export complete: {out}",
  "c.export.summary": "  {rows} rows / {collections} collections",

  // ---------------------------------------------------------- commands/export-import.ts (import)
  "c.import.errDbMissing": "✗ DB not found: {path} (run vuagent start first, or start the server once in an empty directory)",
  "c.import.errParse": "✗ Failed to read/parse: {message}",
  "c.import.errSchemaVersion": "✗ Incompatible schemaVersion: file is {file}, this CLI supports {supported} (upgrade the CLI across major versions first)",
  "c.import.errNoRows": "✗ File is missing the rows array",
  "c.import.done": "✓ Import complete (strategy {strategy}): wrote {written}, skipped {skipped}",
  "c.import.perCollection": "    {collection}: wrote {written} / skipped {skipped}",

  // ---------------------------------------------------------- commands/migrate.ts
  "c.migrate.errSourceMissing": "✗ Source DB not found: {path}",
  "c.migrate.dryRunSummary": "[dry-run] source {rows} rows: would copy {copied}, conflict-skip {conflicts}",
  "c.migrate.perCollection": "    {collection}: copied {copied} / conflicts {conflicts}",
  "c.migrate.done": "✓ Migration complete: source {scanned} rows → copied {copied} / conflict-skipped {conflicts}{vacuum}",
  "c.migrate.vacuumDoneSuffix": " (VACUUM executed)",
  "c.migrate.sourceKept": "  Source DB left untouched: {path} (delete manually once verified)",
  "c.migrate.errDbMissing": "✗ DB not found: {path}",
  "c.migrate.checkpointDryRun": "[dry-run] legacy turn {turns} / checkpoint {checkpoints} / snapshots {kb} KB would move into session_checkpoints",
  "c.migrate.dryRunMaterialize": "  turns to materialize content: {count}",
  "c.migrate.dryRunExecHint": "  Running without --dry-run backs up to exports/ via VACUUM first, then turns turn rows into metadata (originals are preserved in the backup)",
  "c.migrate.backedUp": "✓ Backed up: {path} ({kb} KB)",
  "c.migrate.checkpointDone": "✓ Migration complete: turns {turns} / checkpoints {checkpoints} / content materialized for {materialized} turns",
  "c.migrate.checkpointDoneNote": "  Snapshots moved into session_checkpoints; turn rows now hold metadata only (detail API slims down immediately)",
  "c.migrate.vacuumDone": "  ✓ VACUUM complete (DB file compacted: {kb} KB)",
  "c.migrate.vacuumHint": "  Space reclaim: rerun with --vacuum to compact now (freed pages are left for natural reuse first)",
  "c.migrate.warnInstanceRunning": "⚠ Running instance detected (pid {pid}) — stop the server before write migrations",
  "c.migrate.errNoTarget": "✗ Missing migration target: --from <db> (scattered-DB relocation) or --checkpoints (W2 row-split migration)",

  // ---------------------------------------------------------- commands/prune.ts
  "c.prune.errDbMissing": "✗ DB not found: {path}",
  "c.prune.errMissingOlderThan": "✗ Missing --older-than <duration> (e.g. 30d) — prune requires an explicit deletion scope",
  "c.prune.errInvalidDuration": "✗ Invalid --older-than format: {value} (examples: 30d / 12h / 45m)",
  "c.prune.dryRunHeader": "[dry-run] sessions updated before {cutoff} would be deleted ({count}):",
  "c.prune.untitled": "(untitled)",
  "c.prune.dryRunNone": "    (none)",
  "c.prune.dryRunExecHint": "  Run without --dry-run to cascade-delete turn and checkpoint rows; --vacuum reclaims space",
  "c.prune.nothingToDelete": "✓ No sessions matched the scope; nothing was deleted",
  "c.prune.vacuumDone": "✓ VACUUM complete (DB file compacted)",
  "c.prune.done": "✓ Deleted {sessions} sessions (turn/checkpoint rows cascaded) + {cost} cost records",
  "c.prune.vacuumHint": "  Space reclaim: add --vacuum to compact now (or leave pages for future reuse)",

  // ---------------------------------------------------------- lib/db.ts (deep-module fallback)
  "c.db.sqliteUnavailable":
    "Node {version} does not provide a working node:sqlite. Upgrade to Node ≥ 22.13 (or 23.4+) and retry; you can also re-check the environment with `vuagent doctor`.",

  // ---------------------------------------------------------- lib/lock.ts (deep-module fallback)
  "c.lock.errStaleRenameFailed": "Failed to clear stale lock: {message}",
  "c.lock.errConcurrentCreate": "Lock file was created concurrently; failed to acquire lock",
};
