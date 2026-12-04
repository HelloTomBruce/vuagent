#!/usr/bin/env node
/**
 * console 产物样式自足性检查（CI 构建后门禁）。
 *
 * 动机：0.12.0 发布了「按钮没有样式」的 console —— `@vuagent/ui/src/index.ts` 的裸
 * CSS import 被消费方构建当成纯副作用消除（包 `sideEffects` 未覆盖入口文件），
 * 而既有门禁只看「有没有 CSS 文件 / 有没有 tokens」，于是全绿放行。
 *
 * 检查：`apps/console/dist/assets/*.css` 里必须能找到 CONSOLE_CSS_MARKERS 的每条探针
 * （令牌、shell、按钮变体、动效类、表面类）。缺失即失败，并指向最可能的根因。
 *
 * 用法：node scripts/check-console-css.mjs [--json]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CONSOLE_CSS_MARKERS, findMissingMarkers } from "./lib/console-css-markers.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const assetsDir = path.join(root, "apps/console/dist/assets");
const asJson = process.argv.includes("--json");

function fail(msg) {
  if (asJson) console.log(JSON.stringify({ ok: false, error: msg }, null, 2));
  else console.error(`✗ ${msg}`);
  process.exit(1);
}

if (!fs.existsSync(assetsDir)) {
  fail("找不到 apps/console/dist/assets —— 先跑 `pnpm build`（本检查依赖构建产物）");
}

const cssFiles = fs
  .readdirSync(assetsDir)
  .filter((f) => f.endsWith(".css"))
  .map((f) => path.join(assetsDir, f));
if (cssFiles.length === 0) fail("apps/console/dist/assets 下没有 CSS 文件（样式未参与构建）");

// 单入口构建通常只有一个 CSS；多文件时按「全部内容拼接」判定（分块不影响自足性语义）
const cssText = cssFiles.map((f) => fs.readFileSync(f, "utf8")).join("\n");
const missing = findMissingMarkers(cssText);

if (missing.length > 0) {
  const detail = [
    `console 产物样式不自足，缺 ${missing.length} 项：`,
    ...missing.map((m) => `  - ${m}`),
    "",
    "最可能的根因：`packages/ui` 的 `sideEffects` 未覆盖 `./src/index.ts`，",
    "消费方构建把入口里的裸 CSS import（button/motion/surface）当成纯副作用消除了。",
    "该失效只在构建产物出现，dev（pnpm console）看不出来——改完请重跑 `pnpm build`。",
  ].join("\n");
  if (asJson) {
    console.log(JSON.stringify({ ok: false, missing, files: cssFiles.map((f) => path.basename(f)) }, null, 2));
  } else {
    console.error(`✗ ${detail}`);
  }
  process.exit(1);
}

if (asJson) {
  console.log(
    JSON.stringify(
      { ok: true, markers: CONSOLE_CSS_MARKERS.length, files: cssFiles.map((f) => path.basename(f)), bytes: cssText.length },
      null,
      2
    )
  );
} else {
  const kb = (cssText.length / 1024).toFixed(0);
  console.log(
    `✓ console 样式自足（${cssFiles.length} 个 CSS / ${kb}KB，${CONSOLE_CSS_MARKERS.length} 项标记全命中）`
  );
}
