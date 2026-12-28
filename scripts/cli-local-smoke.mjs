#!/usr/bin/env node
/**
 * 发布前本地冒烟（**用户视角**）：pack → 装到临时 prefix → 真跑 `vuagent` → 断言
 * 「装出来的东西」能用，包括**样式是否自足**（0.7.0 生产 console 缺 tokens.css 的
 * 事故就属于这类：包能装、服务能起，但页面样式全崩，只有真跑起来才看得见）。
 *
 * 用法：pnpm cli:smoke [--keep]
 *   --keep  保留临时目录（排查用，路径会打印）
 *
 * 断言见 scripts/lib/smoke-runtime.mjs（与 `pnpm smoke:published` 共用同一套）：
 *  1. 安装后 `vuagent --version` 正常；
 *  2. 起服务后 /api/health 200；
 *  3. /console 返回 SPA 入口；
 *  4. 页面引用的 CSS 含 --va-bg 令牌（样式自足性，用户视角版本）；
 *  5. 第二实例拒绝（exit 3）；
 *  6. SIGINT 优雅退出（exit 0 且锁删除）；
 *  7. envoy 入口解析链（装出来的 server 解析出可执行入口，0.23.0 嵌套安装回归门禁）。
 * 全过 exit 0，任一失败 exit 1 并打印细节。
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runSmokeRuntime } from "./lib/smoke-runtime.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const KEEP = process.argv.includes("--keep");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "vuagent-cli-smoke-"));
const PACKS = path.join(TMP, "packs");
const PREFIX = path.join(TMP, "prefix");
const HOME = path.join(TMP, "home");
const NPM_CACHE = path.join(TMP, "npm-cache");
const PKGS = [
  "packages/protocol",
  "packages/server",
  "packages/ui",
  "packages/cli",
  "apps/console", "packages/envoy"];

const log = (msg) => console.log(`[cli:smoke] ${msg}`);

const fail = (msg) => {
  console.error(`\n✗ ${msg}`);
  if (KEEP) console.error(`  临时目录保留：${TMP}`);
  else fs.rmSync(TMP, { recursive: true, force: true });
  process.exit(1);
};

function sh(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: "utf8", ...opts });
  if (r.status !== 0) {
    fail(`${cmd} ${args.join(" ")} 失败：\n${(r.stderr || r.stdout || "").slice(-1500)}`);
  }
  return r;
}

(async () => {
  if (process.platform === "win32") {
    fail("Windows 上 npm 全局 bin 是 vuagent.cmd（不在 bin/ 目录），本脚本暂未适配——见 tasks/todo.md T19");
  }
  log(`临时目录 ${TMP}`);
  fs.mkdirSync(PACKS, { recursive: true });

  // 1) 构建 + 打包（pack 会触发 prepublishOnly 里的 build）
  log("构建 + 打包 6 个包 ...");
  for (const pkg of PKGS) {
    sh("pnpm", ["pack", "--pack-destination", PACKS], { cwd: path.join(ROOT, pkg) });
  }
  const tarballs = fs
    .readdirSync(PACKS)
    .filter((f) => f.endsWith(".tgz"))
    .map((f) => path.join(PACKS, f));
  if (tarballs.length !== 6) fail(`期望 6 个 tarball，实际 ${tarballs.length}`);

  // 2) 装到临时 prefix（模拟 `npm i -g`）。
  //    --install-strategy=nested：布局确定性——六包多根安装下根包固定在顶层
  //    （布局 B：server 与 cli 顶层兄弟），与 smoke:published 的单根安装
  //    （布局 C：依赖嵌进 cli/node_modules，事故形态）互补，两条门禁合起来
  //    把两种真实布局都钉死。
  log("npm i -g --prefix <tmp> --install-strategy=nested ...");
  sh("npm", ["i", "-g", "--prefix", PREFIX, "--install-strategy=nested", "--cache", NPM_CACHE, ...tarballs]);

  const bin = path.join(PREFIX, "bin", "vuagent");
  if (!fs.existsSync(bin)) fail("安装后没有 vuagent 可执行文件");

  // 3) 运行时断言（与 smoke:published 共用）
  const { version } = await runSmokeRuntime({ bin, home: HOME, log });

  console.log(`\n✓ 本地冒烟全过（vuagent ${version}，console 样式自足）`);
  if (KEEP) log(`临时目录保留：${TMP}`);
  else fs.rmSync(TMP, { recursive: true, force: true });
  process.exit(0);
})().catch((err) => fail(String(err?.message ?? err)));
