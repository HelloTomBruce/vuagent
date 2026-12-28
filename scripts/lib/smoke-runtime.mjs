/**
 * 运行时冒烟断言（**装出来之后**那一段）：本地打包产物与 registry 发布产物共用。
 *
 * 为什么单独抽出来：`pnpm cli:smoke`（本地 pack）与 `pnpm smoke:published`
 * （registry 安装）对「装出来的东西能不能用」的断言必须逐字一致——0.7.0 生产
 * console 样式崩坏就是因为「包能装、服务能起」但没人跑起来看，本地绿不等于发布物绿。
 * 本模块只管断言，**安装来源由调用方决定**（本地 tarball / registry 版本）。
 *
 * 断言（与 docs/contributing/local-debugging.md 的表一一对应）：
 *  1. `vuagent --version` 正常、`vuagent paths` 正常；
 *  2. 起服务后 `/api/health` 200；
 *  3. `/` 与 `/console` 都返回 SPA 入口；
 *  4. 入口引用的 CSS 含 `--va-bg` 令牌 / `.va-console` / 满高布局（样式自足）；
 *  5. 第二实例 exit 3（单实例锁）；
 *  6. SIGINT exit 0 且锁删除（优雅停机）；
 *  7. envoy 入口解析链：调**装出来的** `@vuagent/server` 的 `resolveEnvoyLaunch()`
 *     （fromFile 即安装树内 server 模块位置，与生产派发条件逐字一致）→ 解析出
 *     存在的入口文件 → 真拉子进程跑 `envoy --help`。
 *     0.23.0 事故回归门禁：npm 全局可能非 hoist（@vuagent/* 嵌进
 *     cli/node_modules/@vuagent/），硬编码向上找兄弟 cli 落空 → ENTRY_NOT_FOUND。
 *
 * 失败一律抛 SmokeAssertionError；本模块负责杀掉自己拉起的服务子进程
 * （父进程退出不会带走子进程，游离子进程会占端口和锁——踩过同类事故）。
 */

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { findMissingMarkers } from "./console-css-markers.mjs";

export class SmokeAssertionError extends Error {}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** fetch 必须带超时：本地服务半死（连接建立但不响应）时，无超时的 fetch 会一直挂着 */
const FETCH_TIMEOUT_MS = 10_000;

async function fetchText(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  return { status: res.status, text: await res.text() };
}

/** spawnSync 失败原因（退出码 / 信号 / ENOENT 等），让失败信息一眼可诊断 */
function why(r) {
  if (r.error?.code) return `（${r.error.code}）`;
  if (r.signal) return `（signal ${r.signal}）`;
  return "";
}

/**
 * 从装出来的 vuagent 可执行文件出发，定位同安装树里的 @vuagent/server 包根。
 * npm 全局安装不保证 hoist：@vuagent/* 可能是 server 的顶层兄弟，也可能整族
 * 嵌进 cli/node_modules/@vuagent/（0.23.0 本机实证）——两层都要找，逐级向上走。
 */
function locateInstalledServerRoot(binPath) {
  let dir = path.dirname(fs.realpathSync(binPath));
  for (let i = 0; i < 10; i++) {
    for (const candidate of [
      path.join(dir, "node_modules", "@vuagent", "server"),
      path.join(dir, "@vuagent", "server"),
    ]) {
      if (fs.existsSync(path.join(candidate, "package.json"))) return candidate;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

/**
 * 断言 7：envoy 入口解析链（发布形态必测——typecheck/test 全绿也拦不住
 * 「只在安装布局下触发」的解析 bug，0.23.0 实证）。
 * 关键设计：调的是**装出来的** mission-process.js，`resolveEnvoyLaunch()` 无参
 * 调用时 fromFile = 安装树内 server 模块自身位置——与父会话派发时的生产条件
 * 逐字一致；随后真拉子进程跑 `envoy --help`，证明解析出的入口可执行。
 */
async function checkEnvoyEntryLaunch({ bin: binPath, log }) {
  // 门禁保真（0.23.0 评审发现）：VUAGENT_ENVOY_ENTRY 是解析链第一优先级，
  // 开发者本机若残留该变量（照旧错误提示设过），本断言会静默测 env 分支而
  // 非解析链——冒烟进程内强制清掉，测的就是真实解析路径。
  const prevEntry = process.env.VUAGENT_ENVOY_ENTRY;
  if (prevEntry !== undefined) {
    delete process.env.VUAGENT_ENVOY_ENTRY;
    log("⚠ 检测到 VUAGENT_ENVOY_ENTRY 已设置——冒烟进程内临时清除，断言 7 才能测到真实解析链");
  }
  try {
    const serverRoot = locateInstalledServerRoot(binPath);
    if (!serverRoot) {
      throw new SmokeAssertionError(`安装树里找不到 @vuagent/server（bin=${binPath}）`);
    }
    let launch;
    try {
      const mod = await import(
        pathToFileURL(path.join(serverRoot, "dist", "core", "mission-process.js")).href
      );
      launch = mod.resolveEnvoyLaunch();
    } catch (err) {
      throw new SmokeAssertionError(
        `envoy 入口解析失败（安装布局兜底失效？serverRoot=${serverRoot}）：${err.message}`,
      );
    }
    const entry = launch.baseArgs?.[0];
    if (!entry || !fs.existsSync(entry)) {
      throw new SmokeAssertionError(
        `envoy 入口解析结果不存在：${JSON.stringify(launch)}（serverRoot=${serverRoot}）`,
      );
    }
    const probe = spawnSync(launch.cmd, [...launch.baseArgs, "envoy", "--help"], {
      encoding: "utf8",
      timeout: 60_000,
      ...(launch.cwd ? { cwd: launch.cwd } : {}),
    });
    if (probe.status !== 0) {
      throw new SmokeAssertionError(
        `envoy 入口子进程退出码 ${probe.status}${why(probe)}：${(probe.stderr || probe.stdout || "").slice(-600)}`,
      );
    }
    log(`✓ envoy 入口解析 + 子进程执行（${path.relative(serverRoot, entry) || entry}）`);
  } finally {
    if (prevEntry !== undefined) process.env.VUAGENT_ENVOY_ENTRY = prevEntry;
  }
}

/**
 * @param {object} opts
 * @param {string} opts.bin   vuagent 可执行文件绝对路径
 * @param {string} opts.home  隔离的 VUAGENT_HOME（勿污染真实数据目录）
 * @param {(msg: string) => void} opts.log
 * @returns {Promise<{version: string}>} 装出来并跑通的版本（调用方据此比对目标版本）
 */
export async function runSmokeRuntime({ bin, home, log }) {
  const env = { ...process.env, VUAGENT_HOME: home, CI: "1" };
  /** @type {import("node:child_process").ChildProcess | null} */
  let child = null;

  try {
    // 1) 可执行文件 + 版本
    const v = spawnSync(bin, ["--version"], { env, encoding: "utf8", timeout: 30_000 });
    if (v.status !== 0) {
      throw new SmokeAssertionError(
        `vuagent --version 退出码 ${v.status}${why(v)}：${(v.stderr || v.stdout || "").slice(-800)}`,
      );
    }
    const version = String(v.stdout).trim();
    if (!/^\d+\.\d+\.\d+/.test(version)) {
      throw new SmokeAssertionError(`--version 输出异常：${JSON.stringify(version)}`);
    }
    log(`✓ vuagent --version = ${version}`);

    // 1b) paths：数据目录解析（旧 Publish smoke 的断言，别在解耦时丢覆盖）
    const paths = spawnSync(bin, ["paths"], { env, encoding: "utf8", timeout: 30_000 });
    if (paths.status !== 0) {
      throw new SmokeAssertionError(
        `vuagent paths 退出码 ${paths.status}${why(paths)}：${(paths.stderr || paths.stdout || "").slice(-800)}`,
      );
    }
    log("✓ vuagent paths 正常");

    // 1c) envoy 入口解析链（发布形态必测，见函数注释）
    await checkEnvoyEntryLaunch({ bin, log });

    // 2) 起服务（--port 0 → 从启动横幅读实际端口，避免固定端口撞车）
    let output = "";
    child = spawn(bin, ["--port", "0", "--no-open"], {
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout.on("data", (d) => (output += String(d)));
    child.stderr.on("data", (d) => (output += String(d)));

    let port = 0;
    for (let i = 0; i < 100 && !port; i++) {
      const m = output.match(/server\s+http:\/\/127\.0\.0\.1:(\d+)/);
      if (m) port = Number(m[1]);
      else await wait(200);
    }
    if (!port) {
      throw new SmokeAssertionError(`启动横幅里没读到端口：\n${output.slice(-1200)}`);
    }

    // 3) 健康检查
    let health = 0;
    for (let i = 0; i < 60 && health !== 200; i++) {
      try {
        health = (
          await fetch(`http://127.0.0.1:${port}/api/health`, {
            signal: AbortSignal.timeout(5_000),
          })
        ).status;
      } catch {
        /* 尚未就绪 */
      }
      if (health !== 200) await wait(300);
    }
    if (health !== 200) throw new SmokeAssertionError(`/api/health = ${health}`);
    log("✓ /api/health 200");

    // 4) console 入口 + 样式自足性（0.7.0 事故的用户视角版本）
    const root = await fetchText(`http://127.0.0.1:${port}/`);
    if (root.status !== 200 || !root.text.includes('<div id="app">')) {
      throw new SmokeAssertionError(`/ 异常：status=${root.status}（console 静态页不可用？）`);
    }
    log("✓ / 返回 console 静态页");

    const page = await fetchText(`http://127.0.0.1:${port}/console`);
    if (page.status !== 200 || !page.text.includes('<div id="app">')) {
      throw new SmokeAssertionError(`/console 异常：status=${page.status}`);
    }
    log("✓ /console 返回 SPA 入口");

    const cssHref = /<link[^>]+href="([^"]+\.css)"/.exec(page.text)?.[1];
    if (!cssHref) throw new SmokeAssertionError("入口 HTML 里没有 CSS 链接（样式未参与构建？）");
    const css = await fetchText(`http://127.0.0.1:${port}${cssHref}`);
    if (css.status !== 200) throw new SmokeAssertionError(`CSS 取不到：${cssHref} → ${css.status}`);
    // 标记表与 CI 门禁（scripts/check-console-css.mjs）共用：0.12.0 的「按钮没样式」
    // 正是只查令牌、不查共享类漏掉的，所以这里必须逐条比对真实规则
    const missing = findMissingMarkers(css.text);
    if (!/height:\s*100%/.test(css.text)) missing.push("满高布局（shell.css 未引入）");
    if (missing.length) throw new SmokeAssertionError(`样式不自足 → 缺 ${missing.join("、")}`);
    log(`✓ 样式自足（${cssHref}，令牌 / shell / 按钮 / 动效 / 表面类全命中）`);

    // 5) 单实例锁：同数据目录第二个实例必须拒绝
    const second = spawnSync(bin, ["--port", "0", "--no-open"], {
      env,
      encoding: "utf8",
      timeout: 20_000,
    });
    if (second.status !== 3) {
      throw new SmokeAssertionError(`第二实例退出码 ${second.status}${why(second)}（期望 3）`);
    }
    log("✓ 第二实例按预期拒绝（exit 3）");

    const lockFile = path.join(home, "run", "harness.lock");
    if (!fs.existsSync(lockFile)) throw new SmokeAssertionError("运行中却没有锁文件");

    // 6) 优雅退出
    const exited = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(-1), 15_000);
      timer.unref?.(); // 优雅退出成功时别让 15s 定时器拖住进程
      child.once("exit", (code) => {
        clearTimeout(timer);
        resolve(code);
      });
      child.kill("SIGINT");
    });
    if (exited !== 0) throw new SmokeAssertionError(`SIGINT 退出码 ${exited}（期望 0）`);
    if (fs.existsSync(lockFile)) throw new SmokeAssertionError("优雅退出后锁未删除");
    log("✓ SIGINT 优雅退出（exit 0，锁已删除）");

    return { version };
  } catch (err) {
    if (child && child.exitCode === null) {
      try {
        child.kill("SIGKILL");
      } catch {
        /* 已退出 */
      }
    }
    throw err;
  }
}
