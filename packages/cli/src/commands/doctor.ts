/**
 * vuagent doctor —— 数据目录与运行环境体检（M3/T14）。
 *
 * 检查面：node:sqlite 可用性、数据目录与权限、库完整性与体积、WAL 阈值（>32MB 提示
 * backup）、top sessions by size + 最大 turn 行（W2 性能指标）、单实例锁状态、端口占用、
 * 模型凭据、console 资源解析。
 * --fix-lock：清残留锁（用户确认进程已死后的手动兜底，配合提示语）。
 * --json：机器可读输出。退出码：0 = 无 error（warn 不红），1 = 有 error。
 */
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import type { DataPaths } from "@vuagent/server";
import { loadMcpConfigFile } from "@vuagent/server";
import { SeatbeltSandboxProvider, WindowsAccountSandboxProvider } from "@vuagent/server";
import { forceClearLock, readLock, pidAlive } from "../lib/lock.js";
import { loadSqlite, openDb, turnSizeLeaderboard } from "../lib/db.js";
import { resolveEndpointHeaders } from "@vuagent/server";
import { resolveConsoleDir } from "../lib/console-resolve.js";
import { resolveCliCopy, type CliCopyFn } from "../locale/index.js";

export type CheckStatus = "ok" | "warn" | "error";

export interface DoctorCheck {
  check: string;
  status: CheckStatus;
  detail: string;
  hint?: string;
}

export function formatBytes(n: number): string {
  if (n >= 1048576) return `${(n / 1048576).toFixed(1)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${n} B`;
}

const WAL_WARN_BYTES = 32 * 1024 * 1024;

export async function runDoctor(paths: DataPaths, options: { json?: boolean; fixLock?: boolean; port?: number }, t?: CliCopyFn): Promise<DoctorCheck[]> {
  // t 未透传（直调/测试）时按 VUAGENT_LANG env 兜底，默认 zh（零行为变化）
  const copy = t ?? resolveCliCopy(process.env.VUAGENT_LANG);
  const checks: DoctorCheck[] = [];
  const add = (check: string, status: CheckStatus, detail: string, hint?: string) =>
    checks.push({ check, status, detail, hint });

  // ① node:sqlite 可用性（CLI 全部命令的地基）
  try {
    const { DatabaseSync: Probe } = await loadSqlite();
    const mem = new Probe(":memory:");
    const v = (mem.prepare("SELECT sqlite_version() AS v").get() as { v: string }).v;
    add("node:sqlite", "ok", copy("c.doctor.sqliteOk", { version: v, node: process.version }));
    mem.close();
  } catch (err) {
    add("node:sqlite", "error", copy("c.doctor.sqliteUnavailable", { message: (err as Error).message }), copy("c.doctor.sqliteUpgradeHint"));
  }

  // ② 数据目录与权限
  const dataDirExists = fs.existsSync(paths.dataDir.path);
  if (!dataDirExists) {
    add("data-dir", "warn", copy("c.doctor.dataDirMissing", { path: paths.dataDir.path, source: paths.dataDir.source }), copy("c.doctor.dataDirAutoCreateHint"));
  } else if (process.platform !== "win32") {
    const mode = fs.statSync(paths.dataDir.path).mode & 0o777;
    if (mode & 0o077) {
      add("data-dir", "warn", copy("c.doctor.dataDirPermsTooWide", { path: paths.dataDir.path, mode: (mode & 0o777).toString(8).padStart(3, "0") }), copy("c.doctor.dataDirPermsHint"));
    } else {
      add("data-dir", "ok", copy("c.doctor.dataDirOk0700", { path: paths.dataDir.path }));
    }
  } else {
    add("data-dir", "ok", `${paths.dataDir.path}`);
  }

  // ③④⑤ 库完整性 / 体积 / WAL / top sessions（库存在才做）
  const dbFile = paths.dbPath.path;
  const walFile = `${dbFile}-wal`;
  if (dbFile === ":memory:") {
    add("db", "warn", copy("c.doctor.dbInMemory"));
  } else if (!fs.existsSync(dbFile)) {
    add("db", "warn", copy("c.doctor.dbMissing", { path: dbFile }), copy("c.doctor.dataDirAutoCreateHint"));
  } else {
    const dbSize = fs.statSync(dbFile).size;
    let db: Awaited<ReturnType<typeof openDb>> | undefined;
    try {
      db = await openDb(dbFile);
      const quick = (db.prepare("PRAGMA quick_check").get() as { quick_check: string }).quick_check;
      if (quick === "ok") {
        add("db", "ok", copy("c.doctor.dbOk", { path: dbFile, size: formatBytes(dbSize) }));
      } else {
        add("db", "error", copy("c.doctor.dbIntegrityBad", { result: quick }), copy("c.doctor.dbIntegrityHint"));
      }

      // W2 性能指标：top sessions by size + 最大 turn 行
      const top = turnSizeLeaderboard(db, 3);
      if (top.length > 0) {
        const maxTurn = Math.max(...top.map((t) => t.maxTurnBytes));
        for (const row of top.slice(0, 1)) {
          add(
            "top-session",
            row.bytes > 64 * 1048576 ? "warn" : "ok",
            copy("c.doctor.topSession", { sessionId: row.sessionId.slice(0, 24), bytes: formatBytes(row.bytes), turns: row.turns, maxTurn: formatBytes(row.maxTurnBytes) }),
            row.bytes > 64 * 1048576 ? copy("c.doctor.topSessionHint") : undefined,
          );
        }
        if (maxTurn > 3 * 1024 * 1024) {
          add("turn-row", "warn", copy("c.doctor.turnRowLarge", { size: formatBytes(maxTurn) }), copy("c.doctor.turnRowHint"));
        }
      }
      // 供应商端点 → 解析后的域名规则（用户能看懂「为什么这个端点多带了头」）
      const providerRows = db
        .prepare("SELECT data FROM kv_store WHERE collection = 'providers'")
        .all() as Array<{ data: string }>;
      // 只列有规则命中的供应商 + 一行汇总：20 家供应商全列会把体检报告淹掉
      const ruleRows: string[] = [];
      for (const row of providerRows) {
        let prov: { name?: string; provider?: string; baseUrl?: string };
        try {
          prov = JSON.parse(row.data) as typeof prov;
        } catch {
          continue;
        }
        if (!prov.baseUrl) continue;
        const resolved = resolveEndpointHeaders({
          baseUrl: prov.baseUrl,
          protocol: prov.provider === "anthropic" ? "anthropic" : "openai",
        });
        const applied = resolved.ruleIds.length > 0 ? copy("c.doctor.ruleApplied", { rules: resolved.ruleIds.join(", ") }) : "";
        const skipped =
          resolved.skippedRuleIds.length > 0 ? copy("c.doctor.ruleSkipped", { rules: resolved.skippedRuleIds.join(", ") }) : "";
        const detail = [applied, skipped].filter(Boolean).join(copy("c.doctor.ruleJoin"));
        if (!detail) continue;
        const name = prov.name ?? copy("c.doctor.unnamedProvider");
        ruleRows.push(copy("c.doctor.ruleRow", { name, detail }));
        if (resolved.notes[0]) add("provider-rule", "ok", copy("c.doctor.providerRuleNote", { name, note: resolved.notes[0] }));
      }
      if (ruleRows.length > 0) {
        add(
          "provider-rules",
          "ok",
          copy("c.doctor.providerRulesSummary", {
            count: ruleRows.length,
            rows: ruleRows.slice(0, 3).join(copy("c.doctor.ruleJoin")),
          }) + (ruleRows.length > 3 ? copy("c.doctor.providerRulesMore", { count: ruleRows.length }) : ""),
        );
      }

      // close 由下方 finally 统一执行（成功/异常路径一处收口，避免双关）
    } catch (err) {
      add("db", "error", copy("c.doctor.dbOpenFailed", { message: (err as Error).message }));
    } finally {
      // 句柄不依赖 GC 终结器释放（Windows 上打开的库文件不可删除——测试清理会
      // EBUSY；中间路径抛错也必须关，finally 是唯一可靠位置）
      try {
        db?.close();
      } catch {
        /* 已关闭 */
      }
    }

    // WAL 阈值
    const walSize = fs.existsSync(walFile) ? fs.statSync(walFile).size : 0;
    if (walSize > WAL_WARN_BYTES) {
      add("wal", "warn", copy("c.doctor.walLarge", { size: formatBytes(walSize) }), copy("c.doctor.walHint"));
    } else {
      add("wal", "ok", `${formatBytes(walSize)}`);
    }
  }

  // ⑥ 单实例锁
  if (options.fixLock) {
    const removed = forceClearLock(paths.lockFile);
    add("lock", removed ? "ok" : "ok", removed ? copy("c.doctor.lockCleared") : copy("c.doctor.lockNothingToClear"));
  } else if (fs.existsSync(paths.lockFile)) {
    const holder = readLock(paths.lockFile);
    if (holder && pidAlive(holder.pid)) {
      add("lock", "warn", copy("c.doctor.lockHeld", { pid: holder.pid, port: holder.port, version: holder.version || "?" }), copy("c.doctor.lockHeldHint"));
    } else {
      add("lock", "warn", copy("c.doctor.lockStale"), copy("c.doctor.lockStaleHint"));
    }
  } else {
    add("lock", "ok", copy("c.doctor.lockNone"));
  }

  // ⑦ 端口占用（默认端口或 --port 指定值）
  const port = options.port ?? 6880;
  const portBusy = await new Promise<boolean>((resolve) => {
    const probe = net.createServer();
    probe.once("error", () => resolve(true));
    probe.listen(port, "127.0.0.1", () => probe.close(() => resolve(false)));
  });
  if (portBusy) {
    add("port", "warn", copy("c.doctor.portBusy", { port }), copy("c.doctor.portBusyHint"));
  } else {
    add("port", "ok", copy("c.doctor.portFree", { port }));
  }

  // ⑧ 模型凭据
  const hasKey = Boolean(process.env.OPENAI_API_KEY || process.env.ANTHROPIC_API_KEY);
  if (hasKey) {
    add("credentials", "ok", copy("c.doctor.credentialsOk"));
  } else {
    add("credentials", "warn", copy("c.doctor.credentialsMissing"), copy("c.doctor.credentialsHint"));
  }

  // ⑨ console 资源
  const consoleRes = resolveConsoleDir({ env: process.env });
  if (consoleRes.dir) {
    add("console", "ok", copy("c.doctor.consoleOk", { path: consoleRes.dir, source: consoleRes.source }));
  } else {
    add("console", "warn", copy("c.doctor.consoleMissing"), copy("c.doctor.consoleHint"));
  }

  // ⑩ MCP 配置（0.9.0 W1）：静态检查配置文件可解析（连接状态需运行时，见服务日志/API）
  try {
    const mcpConfigs = loadMcpConfigFile(paths.mcpConfigPath.path);
    if (mcpConfigs.length === 0) {
      add("mcp", "ok", copy("c.doctor.mcpNone"));
    } else {
      const enabled = mcpConfigs.filter((c) => c.enabled !== false);
      const disabled = mcpConfigs.length - enabled.length;
      add(
        "mcp",
        "ok",
        copy("c.doctor.mcpSummary", {
          enabled: enabled.length,
          extra: disabled ? copy("c.doctor.mcpDisabledPart", { count: disabled }) : "",
          names: enabled.map((c) => c.name).join(", ") || "-",
        }),
      );
    }
  } catch (e) {
    add("mcp", "error", copy("c.doctor.mcpParseFailed", { message: e instanceof Error ? e.message : String(e) }), copy("c.doctor.mcpParseHint"));
  }

  // ⑪ 沙箱（M2/M4 / sandbox-hardfloor-plan §5.3/§7）：darwin 检 seatbelt，win32 检
  // windows-account（账户建置 + 凭据可解密）；其他平台提示 W1 兜底。已配置但 probe
  // 失败 = error——与运行时 fail-closed 语义一致。详细状态可用 `vuagent sandbox status`。
  const providerEnv = (process.env.VUAGENT_SANDBOX_PROVIDER || "").trim().toLowerCase();
  if (process.platform === "win32") {
    const win = new WindowsAccountSandboxProvider({ dataDir: path.dirname(paths.dbPath.path) });
    const probe = await win.probe();
    if (probe.ok) {
      add(
        "sandbox",
        "ok",
        providerEnv === "windows-account"
          ? copy("c.doctor.sandboxWinEnabled")
          : copy("c.doctor.sandboxWinAvailable"),
        providerEnv === "windows-account" ? undefined : copy("c.doctor.sandboxEnableHint"),
      );
    } else {
      add(
        "sandbox",
        providerEnv === "windows-account" ? "error" : "ok",
        providerEnv === "windows-account"
          ? copy("c.doctor.sandboxWinProbeFailed", { reason: probe.reason ?? "" })
          : copy("c.doctor.sandboxWinProbeDegraded"),
      );
    }
  } else if (process.platform !== "darwin") {
    add("sandbox", "ok", copy("c.doctor.sandboxNonDarwin", { platform: process.platform }));
  } else {
    const seatbelt = new SeatbeltSandboxProvider();
    const probe = await seatbelt.probe();
    if (probe.ok) {
      add(
        "sandbox",
        providerEnv === "seatbelt" ? "ok" : "ok",
        providerEnv === "seatbelt"
          ? copy("c.doctor.sandboxSeatbeltEnabled")
          : copy("c.doctor.sandboxSeatbeltAvailable"),
        providerEnv === "seatbelt" ? undefined : copy("c.doctor.sandboxEnableHint"),
      );
    } else {
      add(
        "sandbox",
        providerEnv === "seatbelt" ? "error" : "ok",
        providerEnv === "seatbelt"
          ? copy("c.doctor.sandboxProbeFailed", { reason: probe.reason ?? "" })
          : copy("c.doctor.sandboxProbeDegraded"),
      );
    }
  }

  return checks;
}

/** 输出 + 退出码判定（json 模式下仍返回是否全绿供调用方定退出码） */
export function printDoctorReport(checks: DoctorCheck[], json: boolean, t?: CliCopyFn): boolean {
  const copy = t ?? resolveCliCopy(process.env.VUAGENT_LANG);
  const hasError = checks.some((c) => c.status === "error");
  if (json) {
    console.log(JSON.stringify({ ok: !hasError, checks }, null, 2));
    return !hasError;
  }
  const icon = { ok: "✓", warn: "⚠", error: "✗" } as const;
  for (const c of checks) {
    console.log(`  ${icon[c.status]} ${c.check.padEnd(12)} ${c.detail}`);
    if (c.hint) console.log(`    ↳ ${c.hint}`);
  }
  console.log(hasError ? copy("c.doctor.reportHasError") : copy("c.doctor.reportNoError"));
  return !hasError;
}
