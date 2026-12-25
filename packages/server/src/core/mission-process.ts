/**
 * 特使进程模块（MissionSupervisor 拆分 · 2026-12-25）：
 * 子进程句柄契约、真实 spawn 适配器、CLI 入口解析链——纯进程面，无编排状态。
 * 入口解析链：VUAGENT_ENVOY_ENTRY env → monorepo tsx 直跑源码 → cli/dist 报错。
 */

import { spawn as nodeSpawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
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

export function resolveEnvoyLaunch(explicitEntry?: string): EnvoyLaunch {
  const entry = explicitEntry ?? process.env.VUAGENT_ENVOY_ENTRY;
  if (entry) return { cmd: process.execPath, baseArgs: [entry] };
  const cliDir = fileURLToPath(new URL("../../../cli", import.meta.url));
  const cliSrc = path.join(cliDir, "src", "main.ts");
  const tsxBin = fileURLToPath(
    new URL("../../../server/node_modules/.bin/tsx", import.meta.url)
  );
  if (fs.existsSync(cliSrc) && fs.existsSync(tsxBin)) {
    return { cmd: tsxBin, baseArgs: [cliSrc], cwd: cliDir };
  }
  const dist = path.join(cliDir, "dist", "main.js");
  if (fs.existsSync(dist)) return { cmd: process.execPath, baseArgs: [dist] };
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
