/**
 * 特使进程模块（MissionSupervisor 拆分 · 2026-12-25）：
 * 子进程句柄契约、真实 spawn 适配器、CLI 入口解析链——纯进程面，无编排状态。
 *
 * 入口解析契约（布局无关，部署矩阵见 docs/design/envoy-design.md §5.3）：
 * 唯一定位机制 = Node 模块解析（createRequire）——monorepo workspace 链接 /
 * npm hoist / npm 嵌套 / pnpm store 四种布局天然通吃，不存在任何
 * "../../../pkg" 式目录形状假设：
 *   1. 显式 entry（envoyEntry 选项 / VUAGENT_ENVOY_ENTRY env）——部署方最高优先；
 *   2. 模块解析 @vuagent/cli 包根 → 包根内有 src/main.ts 且 tsx 可解析
 *      （tsx 也是模块解析 + 它自声明的 bin 字段）→ dev 形态 tsx 直跑源码；
 *   3. 否则包根内 dist/main.js → 编译产物形态；
 *   4. 全落空 → fail-closed ENTRY_NOT_FOUND。
 */

import { spawn as nodeSpawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { MissionSupervisorError } from "./mission-events.js";

export interface MissionChildHandle {
  writeStdin(line: string): void;
  kill(signal: string): void;
  onStdoutLine(cb: (line: string) => void): void;
  onStderrLine(cb: (line: string) => void): void;
  onExit(cb: (info: { code: number | null; signal: string | null }) => void): void;
}

export interface MissionSpawnOpts {
  /** 子进程工作目录（tsx 源码形态必须指向 packages/cli） */
  cwd?: string;
}

export type MissionSpawnFn = (
  cmd: string,
  args: string[],
  opts?: MissionSpawnOpts
) => MissionChildHandle;

export interface EnvoyLaunch {
  cmd: string;
  /** spawn 的参数前缀（后续由 supervisor 追加 envoy run --spec ... --data-dir ...） */
  baseArgs: string[];
  /** 子进程工作目录（tsx 形态必须 = packages/cli，源码相对导入与依赖解析依赖它） */
  cwd?: string;
}

/**
 * Node 模块解析定位包根——布局无关的唯一入口定位机制。
 * 优先 `pkg/package.json` 子路径；被 exports 收紧时退回 bare 入口向上找最近的
 * package.json（通用原语：包根必含 package.json，与任何目录形状无关），
 * 并校验包名归属——残缺安装时防止错认祖先包根。
 */
function resolvePackageRoot(name: string, fromFile: string): string | null {
  const req = createRequire(fromFile);
  try {
    return path.dirname(req.resolve(`${name}/package.json`));
  } catch {
    try {
      let dir = path.dirname(req.resolve(name));
      for (;;) {
        const pkgPath = path.join(dir, "package.json");
        if (fs.existsSync(pkgPath)) {
          const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as { name?: string };
          return pkg.name === name ? dir : null;
        }
        const parent = path.dirname(dir);
        if (parent === dir) return null;
        dir = parent;
      }
    } catch {
      return null;
    }
  }
}

/** tsx 可执行入口：tsx 包根 + 它自己 package.json 声明的 bin（不探测任何 .bin 目录） */
function resolveTsxCli(fromFile: string): string | null {
  const tsxRoot = resolvePackageRoot("tsx", fromFile);
  if (!tsxRoot) return null;
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(tsxRoot, "package.json"), "utf8")) as {
      bin?: string | Record<string, string>;
    };
    const bin = typeof pkg.bin === "string" ? pkg.bin : pkg.bin?.tsx;
    return bin ? path.join(tsxRoot, bin) : null;
  } catch {
    return null;
  }
}

export function resolveEnvoyLaunch(explicitEntry?: string, resolveFrom?: string): EnvoyLaunch {
  const entry = explicitEntry ?? process.env.VUAGENT_ENVOY_ENTRY;
  if (entry) return { cmd: process.execPath, baseArgs: [entry] };
  const fromFile = resolveFrom ?? fileURLToPath(import.meta.url);

  const cliRoot = resolvePackageRoot("@vuagent/cli", fromFile);
  const srcEntry = cliRoot ? path.join(cliRoot, "src", "main.ts") : null;
  if (cliRoot && srcEntry && fs.existsSync(srcEntry)) {
    const tsxCli = resolveTsxCli(fromFile);
    if (tsxCli) return { cmd: process.execPath, baseArgs: [tsxCli, srcEntry], cwd: cliRoot };
  }
  const distEntry = cliRoot ? path.join(cliRoot, "dist", "main.js") : null;
  if (distEntry && fs.existsSync(distEntry)) {
    return { cmd: process.execPath, baseArgs: [distEntry] };
  }
  throw new MissionSupervisorError(
    "ENTRY_NOT_FOUND",
    "找不到 envoy CLI 入口：设置 VUAGENT_ENVOY_ENTRY，或构建 packages/cli（pnpm --filter @vuagent/cli build），或在 monorepo 内开发（自动 tsx 直跑源码）"
  );
}

/** 真实 spawn 适配器：child_process → MissionChildHandle（stdout 按行拆分） */
export function realMissionSpawn(cmd: string, args: string[], opts?: MissionSpawnOpts): MissionChildHandle {
  const child: ChildProcess = nodeSpawn(cmd, args, {
    stdio: ["pipe", "pipe", "pipe"],
    env: process.env,
    ...(opts?.cwd ? { cwd: opts.cwd } : {}),
  });
  const splitLines = (stream: NodeJS.ReadableStream | null, cb: (line: string) => void) => {
    if (!stream) return;
    let buf = "";
    stream.setEncoding("utf8");
    stream.on("data", (chunk: string) => {
      buf += chunk;
      let idx: number;
      while ((idx = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (line) cb(line);
      }
    });
  };
  return {
    writeStdin: (line) => child.stdin?.write(`${line}\n`),
    kill: (signal) => child.kill(signal as NodeJS.Signals),
    onStdoutLine: (cb) => splitLines(child.stdout, cb),
    onStderrLine: (cb) => splitLines(child.stderr, cb),
    onExit: (cb) => {
      child.on("exit", (code, signal) => cb({ code, signal }));
      child.on("error", () => cb({ code: null, signal: "spawn-error" }));
    },
  };
}
