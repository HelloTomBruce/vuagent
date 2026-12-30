#!/usr/bin/env node
/**
 * vuagent —— 一条命令起「harness 服务 + console」（0.7.0 M1）。
 *
 * 启动时序（确定性，0.7.0 数据目录规范 §3.1）：
 *   解析参数 → resolveDataPaths → ensureDataDirs → 抢单实例锁 →（端口预检）→
 *   createHarnessServer（显式 dbPath + console 托管）→ 监听 → 打印横幅 → 挂信号。
 *   退出路径先关库后删锁；锁冲突退出码 3，其余错误 1。
 */
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { serve } from "@hono/node-server";
import {
  createHarnessServer,
  resolveDataPaths,
  ensureDataDirs,
  type DataPaths,
} from "@vuagent/server";
import { acquireLock, type LockInfo } from "./lib/lock.js";
import { resolveConsoleDir } from "./lib/console-resolve.js";
import { openBrowser, shouldAutoOpen } from "./lib/open.js";
import { runDoctor, printDoctorReport } from "./commands/doctor.js";
import { runSandboxStatus } from "./commands/sandbox-status.js";
import { runBackup } from "./commands/backup.js";
import { runExport, runImport } from "./commands/export-import.js";
import { runMigrate } from "./commands/migrate.js";
import { runPrune } from "./commands/prune.js";
import { normalizeLang, resolveCliCopy, type CliCopyFn } from "./locale/index.js";

const CLI_VERSION: string = (() => {
  try {
    const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    return String(pkg.version ?? "0.0.0");
  } catch {
    return "0.0.0";
  }
})();

const EXIT_LOCK_HELD = 3;

/* ------------------------------------------------------------------ 参数 */

interface CliArgs {
  command: "start" | "paths" | "version" | "help" | "doctor" | "backup" | "export" | "import" | "migrate" | "prune" | "sandbox";
  port: number;
  host: string;
  dataDir?: string;
  dbPath?: string;
  consoleDir?: string;
  workspace?: string;
  open: boolean;
  json: boolean;
  /** 通用：输出文件 / 输入文件 */
  out?: string;
  in?: string;
  dryRun: boolean;
  fixLock: boolean;
  keep: string[];
  olderThan?: string;
  vacuum: boolean;
  from?: string;
  /** migrate --checkpoints 只迁指定会话（可选） */
  session?: string;
  checkpoints: boolean;
  overwrite: boolean;
  /** --no-channel：启动级禁用 IM 通道（im-channel-design D2b；缺省按 channels.json feature-detect） */
  noChannel: boolean;
  noBackup: boolean;
  strategy?: "skip" | "overwrite";
  /** 输出语言：--lang flag > VUAGENT_LANG env > zh（parseArgs 内归一化） */
  lang: "zh" | "en";
}

function buildHelp(t: CliCopyFn): string {
  return t("c.main.help", { version: CLI_VERSION });
}

/** 参数解析前置扫描 --lang：解析报错本身也要按所选语言输出（flag > env） */
function resolveLangFromArgv(argv: string[]): string | undefined {
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "--lang" && argv[i + 1] !== undefined) return argv[i + 1];
    if (token.startsWith("--lang=")) return token.slice("--lang=".length);
  }
  return undefined;
}

/** 直接从 argv/env 解析取词器（parseArgs 报错与顶层 catch 用，args 尚未产出） */
function resolveCopyFromArgv(argv: string[]): CliCopyFn {
  return resolveCliCopy(normalizeLang(resolveLangFromArgv(argv) ?? process.env.VUAGENT_LANG));
}

function parseArgs(argv: string[]): CliArgs {
  const t = resolveCopyFromArgv(argv);
  const args: CliArgs = {
    command: "start",
    port: Number(process.env.PORT) || 6880,
    host: (process.env.VUAGENT_HOST || "127.0.0.1").trim(),
    open: true,
    json: false,
    dryRun: false,
    fixLock: false,
    keep: [],
    vacuum: false,
    checkpoints: false,
    overwrite: false,
    noBackup: false,
    noChannel: ["1", "true"].includes((process.env.VUAGENT_NO_CHANNEL || "").trim().toLowerCase()),
    lang: normalizeLang(process.env.VUAGENT_LANG),
  };
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    const [flag, inline] = token.includes("=") ? token.split(/=(.*)/s, 2) : [token, undefined];
    const takeValue = (): string => {
      if (inline !== undefined) return inline;
      const next = argv[++i];
      if (next === undefined) throw new Error(t("c.main.errFlagMissingValue", { flag }));
      return next;
    };
    switch (flag) {
      case "--port": args.port = Number(takeValue()); break;
      case "--host": args.host = takeValue().trim(); break;
      case "--data-dir": args.dataDir = takeValue(); break;
      case "--db": args.dbPath = takeValue(); break;
      case "--console-dir": args.consoleDir = takeValue(); break;
      case "--workspace": args.workspace = takeValue(); break;
      case "--open": args.open = true; break;
      case "--no-open": args.open = false; break;
      case "--json": args.json = true; break;
      case "--out": args.out = takeValue(); break;
      case "--dry-run": args.dryRun = true; break;
      case "--fix-lock": args.fixLock = true; break;
      case "--keep": args.keep.push(takeValue()); break;
      case "--older-than": args.olderThan = takeValue(); break;
      case "--vacuum": args.vacuum = true; break;
      case "--from": args.from = takeValue(); break;
      case "--session": args.session = takeValue(); break;
      case "--checkpoints": args.checkpoints = true; break;
      case "--overwrite": args.overwrite = true; break;
      case "--no-backup": args.noBackup = true; break;
      case "--no-channel": args.noChannel = true; break;
      case "--strategy": {
        const v = takeValue();
        if (v !== "skip" && v !== "overwrite") throw new Error(t("c.main.errStrategyInvalid", { value: v }));
        args.strategy = v;
        args.overwrite = v === "overwrite";
        break;
      }
      case "--lang": {
        const v = takeValue().trim().toLowerCase();
        if (!v.startsWith("zh") && !v.startsWith("en")) throw new Error(t("c.main.errLangInvalid", { value: v }));
        args.lang = normalizeLang(v);
        break;
      }
      case "--version": case "-v": args.command = "version"; break;
      case "--help": case "-h": args.command = "help"; break;
      default:
        if (flag.startsWith("-")) throw new Error(t("c.main.errUnknownFlag", { flag }));
        positional.push(flag);
    }
  }
  if (positional.length > 0) {
    const cmd = positional[0];
    if (cmd === "start") args.command = "start";
    else if (cmd === "paths") args.command = "paths";
    else if (cmd === "doctor") args.command = "doctor";
    else if (cmd === "sandbox") args.command = "sandbox";
    else if (cmd === "backup") args.command = "backup";
    else if (cmd === "export") args.command = "export";
    else if (cmd === "import") {
      args.command = "import";
      const file = positional[1];
      if (file) args.in = file;
      else throw new Error(t("c.main.errImportNeedsFile"));
    } else if (cmd === "migrate") args.command = "migrate";
    else if (cmd === "prune") args.command = "prune";
    else if (cmd === "--version" || cmd === "version") args.command = "version";
    else throw new Error(t("c.main.errUnknownCommand", { command: cmd }));
  }
  if (!Number.isInteger(args.port) || args.port < 0 || args.port > 65535) {
    throw new Error(t("c.main.errPortInvalid", { port: args.port }));
  }
  return args;
}

/* ------------------------------------------------------------------ paths */

function printPaths(paths: DataPaths, json: boolean): void {
  if (json) {
    console.log(JSON.stringify(paths, null, 2));
    return;
  }
  const rows: Array<[string, string, string]> = [
    ["data", paths.dataDir.path, paths.dataDir.source],
    ["db", paths.dbPath.path, paths.dbPath.source],
    ["pricing", paths.pricingPath.path, paths.pricingPath.source],
    ["logs", paths.logsDir, paths.dataDir.source],
    ["exports", paths.exportsDir, paths.dataDir.source],
    ["lock", paths.lockFile, paths.dataDir.source],
    ["tmp", paths.tmpDir, paths.dataDir.source],
  ];
  for (const [label, p, source] of rows) {
    console.log(`  ${label.padEnd(8)} ${p}   (${source})`);
  }
}

/* ------------------------------------------------------------------ 端口 */

/** --port 0：预占一个随机可用端口（抢占锁需要 port 落盘；微小竞态可接受） */
function pickFreePort(host: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, host, () => {
      const address = probe.address();
      const port = typeof address === "object" && address ? address.port : 0;
      probe.close(() => resolve(port));
    });
  });
}

/* ------------------------------------------------------------------ 启动 */

async function start(args: CliArgs, t: CliCopyFn): Promise<void> {
  const paths = resolveDataPaths({ dataDir: args.dataDir, dbPath: args.dbPath });
  const inMemory = paths.dbPath.path === ":memory:";
  if (!inMemory) ensureDataDirs(paths);

  // ① 抢锁（先锁后库再监听；:memory: 无数据根，跳过单实例语义）
  let releaseLockFn: (() => void) | null = null;
  if (!inMemory) {
    const port = args.port === 0 ? await pickFreePort(args.host) : args.port;
    args.port = port;
    const info: LockInfo = {
      pid: process.pid,
      startedAt: Date.now(),
      port,
      host: args.host,
      version: CLI_VERSION,
      cwd: process.cwd(),
    };
    const lock = acquireLock(paths.lockFile, info, {
      allowShared: ["1", "true"].includes((process.env.VUAGENT_ALLOW_SHARED || "").trim().toLowerCase()),
    });
    if (!lock.ok) {
      if (lock.reason === "held") {
        const h = lock.holder;
        console.error(t("c.main.errLockHeld", { pid: h.pid, port: h.port, dataDir: paths.dataDir.path }));
        console.error(t("c.main.lockHeldReuse", { host: h.host, port: h.port }));
        console.error(t("c.main.lockHeldAlt"));
        console.error(t("c.main.lockHeldClear"));
        process.exit(EXIT_LOCK_HELD);
      }
      console.error(t("c.main.errLockAcquireFailed", { error: lock.error }));
      process.exit(1);
    }
    releaseLockFn = lock.release;
  } else if (args.port === 0) {
    args.port = await pickFreePort(args.host);
  }

  // ② console 静态资源目录（找不到降级 API-only，提示但不阻断）
  const consoleRes = resolveConsoleDir({ consoleDir: args.consoleDir });

  // ③ 建 server（显式 dbPath——库形态缺省是 :memory:，CLI 必须显式给）
  // mcpConfigPath：0.9.0 W1——文件存在才启用 MCP（createHarnessServer 内部同判），CLI 是 MCP 的入口形态
  const harness = createHarnessServer({
    dbPath: paths.dbPath.path,
    pricingPath: paths.pricingPath.path,
    mcpConfigPath: paths.mcpConfigPath.path,
    ...(consoleRes.dir ? { console: { dir: consoleRes.dir } } : {}),
  });

  // --workspace：headless 环境免「选文件夹」，确保工作区存在
  if (args.workspace) {
    const rootPath = path.resolve(args.workspace);
    const existing = (await harness.workspaceRepo.list()).find((w) => w.rootPath === rootPath);
    if (!existing) {
      await harness.workspaceRepo.create({
        name: path.basename(rootPath),
        rootPath,
        permission: "read-write",
      });
    }
  }

  // ④ 监听（fetch 组合：/api/channel/* 由 channel 管理面接管，其余透传 harness——
  // im-channel-design.md D2b；channel 包 feature-detect 动态加载，未安装返回 null 零成本）
  const channelMgmt = args.noChannel ? null : await bootChannelOptional();
  const channelFetch: typeof harness.app.fetch = channelMgmt
    ? (req) => channelMgmt.handle(req).then((r) => r ?? harness.app.fetch(req))
    : harness.app.fetch;
  const server = serve({ fetch: channelFetch, port: args.port, hostname: args.host }, (info) => {
    const actualPort = info.port;
    args.port = actualPort;
    printBanner(args, paths, consoleRes.source, t);
    if (shouldAutoOpen({ noOpen: !args.open, isTTY: process.stdout.isTTY })) {
      openBrowser(`http://${args.host}:${actualPort}${consoleRes.dir ? "/console" : "/"}`);
    }
  });

  // ⑤ 优雅停机：停受理 → 抽干在途（≤20s）→ 关库 → 删锁 → exit
  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) process.exit(1);
    shuttingDown = true;
    console.log(t("c.main.shutdownSignal", { signal }));
    server.close();
    const deadline = Date.now() + 20_000;
    while (harness.executionHub.runningCount() > 0 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 250));
    }
    await harness.close();
    releaseLockFn?.();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  server.once("error", (err: NodeJS.ErrnoException) => {
    if (err.code === "EADDRINUSE") {
      console.error(t("c.main.errPortInUse", { port: args.port }));
    } else {
      console.error(t("c.main.errListenFailed", { message: err.message }));
    }
    releaseLockFn?.();
    process.exit(1);
  });
}

function printBanner(args: CliArgs, paths: DataPaths, consoleSource: string, t: CliCopyFn): void {
  const base = `http://${args.host}:${args.port}`;
  const hasKey = Boolean(process.env.OPENAI_API_KEY || process.env.ANTHROPIC_API_KEY);
  console.log(`vuagent ${CLI_VERSION}`);
  console.log(`  data     ${paths.dataDir.path}   (${paths.dataDir.source})`);
  console.log(`  db       sqlite  ${paths.dbPath.path}   (${paths.dbPath.source})`);
  console.log(`  server   ${base}`);
  if (consoleSource !== "none") {
    console.log(`  console  ${base}/console   (${consoleSource})`);
  } else {
    console.log(t("c.main.bannerConsoleMissing"));
  }
  if (!hasKey) {
    console.log(t("c.main.bannerNoCredentials"));
  }
}

/* ------------------------------------------------------------------ 入口 */

async function main(): Promise<void> {
  // envoy 子命令前置拦截：自含参数面（--spec/--data-dir），exit code 即 mission
  // 语义（0/1/2/3/4/130），与顶层 CLI 退出码作用域隔离（envoy-design.md §4.1）。
  // 扫描首个位置参数（跳过 flag 与其值）——容错 --console-dir 等被前置注入的形态
  //（cli-dev.mjs 历史行为）， envoy 本体参数面在 commands/envoy.ts 自行解析。
  const argv = process.argv.slice(2);
  const firstPositional = argv.find(
    (a, i) => !a.startsWith("-") && !(i > 0 && argv[i - 1].startsWith("--") && !argv[i - 1].includes("="))
  );
  if (firstPositional === "envoy") {
    const { runEnvoyCommand } = await import("./commands/envoy.js");
    const envoyArgv = argv.slice(argv.indexOf("envoy") + 1);
    process.exit(await runEnvoyCommand(envoyArgv));
  }
  let args: CliArgs;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (err) {
    // 解析失败时按 argv/env 已可判定的语言输出（--lang 前置扫描）
    const t = resolveCopyFromArgv(process.argv.slice(2));
    console.error(`✗ ${(err as Error).message}\n\n${buildHelp(t)}`);
    process.exit(2);
  }
  const t = resolveCliCopy(args.lang);
  // flag → env 同步（i18n Phase 3）：lib/db、lib/lock 等深层模块经 VUAGENT_LANG 兜底取词，
  // 显式 --lang 时回写 env 使全链一致（env 未设或值不同时以 flag 为准）
  if (args.lang) process.env.VUAGENT_LANG = args.lang;
  switch (args.command) {
    case "version":
      console.log(CLI_VERSION);
      return;
    case "help":
      console.log(buildHelp(t));
      return;
    case "paths": {
      const paths = resolveDataPaths({ dataDir: args.dataDir, dbPath: args.dbPath });
      printPaths(paths, args.json);
      return;
    }
    case "doctor": {
      const paths = resolveDataPaths({ dataDir: args.dataDir, dbPath: args.dbPath });
      const checks = await runDoctor(paths, { json: args.json, fixLock: args.fixLock, port: args.port }, t);
      const ok = printDoctorReport(checks, args.json, t);
      process.exit(ok ? 0 : 1);
      return;
    }
    case "sandbox": {
      // 沙箱可用性体检（sandbox-hardfloor-plan §5.4，对齐 vuagent paths 风格）：
      // 配置来源 = 环境变量 > 库内设置 > 默认，故需解析数据路径读库
      const paths = resolveDataPaths({ dataDir: args.dataDir, dbPath: args.dbPath });
      process.exit(await runSandboxStatus({ json: args.json, dbPath: paths.dbPath.path }, t));
      return;
    }
    case "backup": {
      const paths = resolveDataPaths({ dataDir: args.dataDir, dbPath: args.dbPath });
      process.exit(await runBackup({ dbPath: paths.dbPath.path, exportsDir: paths.exportsDir }, { out: args.out, json: args.json }, t));
      return;
    }
    case "export": {
      const paths = resolveDataPaths({ dataDir: args.dataDir, dbPath: args.dbPath });
      process.exit(await runExport({ dbPath: paths.dbPath.path, exportsDir: paths.exportsDir }, { out: args.out, json: args.json }, t));
      return;
    }
    case "import": {
      const paths = resolveDataPaths({ dataDir: args.dataDir, dbPath: args.dbPath });
      process.exit(await runImport({ dbPath: paths.dbPath.path }, path.resolve(args.in ?? ""), { strategy: args.strategy, json: args.json }, t));
      return;
    }
    case "migrate": {
      const paths = resolveDataPaths({ dataDir: args.dataDir, dbPath: args.dbPath });
      process.exit(
        await runMigrate(
          { dbPath: paths.dbPath.path, lockFile: paths.lockFile, exportsDir: paths.exportsDir },
          {
            from: args.from,
            checkpoints: args.checkpoints,
            dryRun: args.dryRun,
            overwrite: args.overwrite,
            noBackup: args.noBackup,
            vacuum: args.vacuum,
            session: args.session,
            json: args.json,
          },
          t,
        ),
      );
      return;
    }
    case "prune": {
      const paths = resolveDataPaths({ dataDir: args.dataDir, dbPath: args.dbPath });
      process.exit(
        await runPrune({ dbPath: paths.dbPath.path }, {
          olderThan: args.olderThan,
          keep: args.keep,
          vacuum: args.vacuum,
          dryRun: args.dryRun,
          json: args.json,
        }, t),
      );
      return;
    }
    case "start":
      await start(args, t);
  }
}

main().catch((err) => {
  const t = resolveCopyFromArgv(process.argv.slice(2));
  console.error(t("c.main.errStartupFailed", { message: err instanceof Error ? err.message : String(err) }));
  process.exit(1);
});

/**
 * IM 通道 feature-detect 接线（im-channel-design.md D2/D2b）：
 * @vuagent/channel-feishu 包已安装且 channels.json 启用时返回管理面（接管
 * /api/channel/* 并按需拉起飞书长连接）；未安装 / --no-channel 返回 null，
 * serve 主流程零影响。动态 import 保证未安装时不进依赖解析失败路径。
 */
async function bootChannelOptional(): Promise<import("@vuagent/channel-feishu").ManagementHandle | null> {
  try {
    const mod = await import("@vuagent/channel-feishu");
    return await mod.bootFeishuChannel({ log: (m) => console.log(m) });
  } catch {
    return null; // 包未安装或启动失败——channel 永不影响 serve 主流程
  }
}
