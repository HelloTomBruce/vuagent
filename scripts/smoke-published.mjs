#!/usr/bin/env node
/**
 * 已发布产物冒烟（**registry 视角**）：装 registry 上的 `@vuagent/cli@<version>` → 真跑
 * → 与本地冒烟（`pnpm cli:smoke`）**同一套断言**（scripts/lib/smoke-runtime.mjs）。
 *
 * 为什么不在 Publish workflow 里等：
 *   npm publish 成功后版本会进入 registry 的 **validate 阶段**，期间 `npm view` 与安装
 *   都解析不到（`notarget`），耗时可达数小时（0.9.0 实证：发布 10 分钟后仍不可解析，
 *   数小时后才可用）。把它塞在 Publish 里等，只会把「上传成功」误判成发布失败——
 *   所以验证与发布解耦，由独立的 `Smoke` workflow 在 validate 结束后跑本脚本。
 *
 * 用法：
 *   pnpm smoke:published --version 0.9.0        # 指定版本
 *   pnpm smoke:published                        # 默认 latest（解析当前 dist-tag）
 *   pnpm smoke:published --version next         # 任意 dist-tag（先解析成具体版本）
 *   pnpm smoke:published --version latest --wait-minutes 240
 *   pnpm smoke:published --version 0.9.0 --keep # 保留临时目录（排查用）
 *
 * 退出码：0 全过；1 断言/安装失败；2 等待超时（版本仍不可解析，通常仍在 validate）。
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runSmokeRuntime } from "./lib/smoke-runtime.mjs";

const args = process.argv.slice(2);
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "vuagent-published-smoke-"));
const PREFIX = path.join(TMP, "prefix");
const HOME = path.join(TMP, "home");
const NPM_CACHE = path.join(TMP, "npm-cache");

const log = (msg) => console.log(`[smoke:published] ${msg}`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function fail(msg, code = 1) {
  console.error(`\n✗ ${msg}`);
  if (KEEP) console.error(`  临时目录保留：${TMP}`);
  else fs.rmSync(TMP, { recursive: true, force: true });
  process.exit(code);
}

const argOf = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  if (i < 0) return dflt;
  const v = args[i + 1];
  if (!v || v.startsWith("--")) fail(`--${name} 缺少取值`);
  return v;
};

const KEEP = args.includes("--keep");
const REQUESTED = argOf("version", "latest");
const WAIT_MIN = Number(argOf("wait-minutes", "180"));
/** CI 侧 job 超时 350 分钟（.github/workflows/smoke.yml），留余量给安装与断言 */
const MAX_WAIT_MIN = 330;
const POLL_MS = 60_000;

/** npm 调用一律隔离 cache：本机全局 cache 可能是 root 所有（EPERM），CI 上也不必污染 runner cache */
function npm(argv, { timeout = 120_000 } = {}) {
  return spawnSync("npm", [...argv, "--cache", NPM_CACHE], { encoding: "utf8", timeout });
}

/**
 * 目标版本：精确版本直接用；`latest` / `next` 等 dist-tag 先解析成具体版本。
 * 不解析就会拿 "next" 去和 packument 里的版本号比对，永远不相等 → 白等到超时。
 */
async function resolveTarget(input) {
  const requested = input.replace(/^v/, ""); // 容忍 v0.9.0 写法
  if (/^\d+\.\d+\.\d+/.test(requested)) return requested;
  for (let i = 1; i <= 5; i++) {
    const r = npm(["view", `@vuagent/cli@${requested}`, "version"]);
    const v = r.status === 0 ? String(r.stdout).trim() : "";
    if (v) {
      log(`dist-tag「${requested}」→ ${v}`);
      return v;
    }
    log(`解析 dist-tag「${requested}」失败（第 ${i} 次），15s 后重试`);
    await wait(15_000);
  }
  fail(`解析 dist-tag「${requested}」失败（registry 不可达？）`);
}

/** 「版本尚不可见」类错误（validate 中 / 刚发布）：E404、ETARGET/notarget */
const NOT_VISIBLE = /E404|ETARGET|notarget|404 Not Found/i;

/**
 * 轮询到「安装方视角可见」为止。
 * 判定与 `npm i` 同一通道（npm view 走 packument），而不是精确版本端点——端点 200
 * 时 packument 仍可能没同步（0.9.0 实证），那时开装必然 notarget。
 */

async function waitUntilResolvable(version) {
  const budgetMs = Math.max(0, WAIT_MIN) * 60_000;
  const deadline = Date.now() + budgetMs;
  let attempt = 0;
  let hardFailures = 0;
  for (;;) {
    attempt++;
    const r = npm(["view", `@vuagent/cli@${version}`, "version"], { timeout: 60_000 });
    if (r.status === 0 && String(r.stdout).trim() === version) {
      log(`✓ registry 可解析 @vuagent/cli@${version}（第 ${attempt} 次探测）`);
      return;
    }
    const err = `${r.stderr || ""}${r.stdout || ""}`;
    if (!NOT_VISIBLE.test(err)) {
      // npm 自身故障（cache 权限 EPERM、registry 5xx、断网）：继续等只会烧掉预算
      hardFailures++;
      log(`第 ${attempt} 次探测异常（第 ${hardFailures} 次硬失败）：${err.trim().slice(-400)}`);
      if (hardFailures >= 3) {
        fail(`npm view 连续 3 次异常退出（不是「版本未可见」类错误），停止等待：\n${err.slice(-800)}`);
      }
      await wait(10_000);
      continue;
    }
    hardFailures = 0;
    if (Date.now() >= deadline) {
      fail(
        `等待 ${WAIT_MIN} 分钟仍未可解析 @vuagent/cli@${version}。\n` +
          `  该版本大概率仍在 npm validate 阶段——validate 结束后重跑本脚本/工作流即可，\n` +
          `  这不是发布失败（Publish 只对「上传成功」负责）。`,
        2,
      );
    }
    const leftMin = Math.max(0, Math.round((deadline - Date.now()) / 60_000));
    log(`第 ${attempt} 次探测：尚不可解析（剩余约 ${leftMin} 分钟）——validate 阶段中`);
    await wait(Math.min(POLL_MS, Math.max(1_000, deadline - Date.now())));
  }
}

(async () => {
  if (!Number.isFinite(WAIT_MIN) || WAIT_MIN < 0) fail("--wait-minutes 需要非负数字");
  if (WAIT_MIN > MAX_WAIT_MIN) {
    fail(`--wait-minutes 上限 ${MAX_WAIT_MIN}（Smoke workflow 的 job 超时 350 分钟）——更长的等待请稍后重跑`);
  }
  if (process.platform === "win32") {
    fail("Windows 上 npm 全局 bin 是 vuagent.cmd（不在 bin/ 目录），本脚本暂未适配——见 tasks/todo.md T19");
  }
  log(`临时目录 ${TMP}`);

  const version = await resolveTarget(REQUESTED);
  log(`目标版本 @vuagent/cli@${version}`);

  await waitUntilResolvable(version);

  // 装到临时 prefix（模拟 `npm i -g`；可见之后再装，仍留少量重试兜 CDN 分片）
  log("npm i -g --prefix <tmp> ...");
  let installed = false;
  for (let i = 1; i <= 5 && !installed; i++) {
    const r = npm(["i", "-g", "--prefix", PREFIX, `@vuagent/cli@${version}`], {
      timeout: 300_000,
    });
    if (r.status === 0) installed = true;
    else {
      log(`安装失败（第 ${i} 次）：${(r.stderr || r.stdout || "").slice(-800)}`);
      if (i < 5) await wait(15_000);
    }
  }
  if (!installed) fail("安装发布产物失败");

  const bin = path.join(PREFIX, "bin", "vuagent");
  if (!fs.existsSync(bin)) fail("安装后没有 vuagent 可执行文件");

  const { version: actual } = await runSmokeRuntime({ bin, home: HOME, log });
  if (actual !== version) {
    fail(`装出来的版本 ${actual} ≠ 目标 ${version}（dist-tag 指向不一致？）`);
  }

  console.log(`\n✓ 已发布产物冒烟全过（@vuagent/cli@${version}，console 样式自足）`);
  if (KEEP) log(`临时目录保留：${TMP}`);
  else fs.rmSync(TMP, { recursive: true, force: true });
  process.exit(0);
})().catch((err) => fail(String(err?.message ?? err)));
