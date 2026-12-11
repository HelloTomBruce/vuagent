#!/usr/bin/env node
/**
 * i18n 守卫（docs/design/i18n-plan.md 3.4）：
 * 1. zh-CN 与 en-US 目录键集合一致、占位符集合一致、en 值无中文字符；
 * 2. packages/ui/src 源码无新增裸中文字面量（注释除外）——防止绕过 useVaCopy 直接写中文。
 *
 * 白名单：
 * - console.warn/error/info 的开发期警告（不面向最终用户，含跨行调用）；
 * - 含 `va-i18n-allow` 标记的行（显式豁免，需注释说明原因）；
 * - FILE_ALLOW 文件级豁免（如 vendored 副本，与 protocol 逐字同步锁死）。
 *
 * 用法：node scripts/check-locale.mjs
 * 退出码：0 通过；1 有违规。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LOCALE_DIR = path.join(ROOT, "packages/ui/src/locale");
const SRC_DIRS = [
  path.join(ROOT, "packages/ui/src/components"),
  path.join(ROOT, "packages/ui/src/composables"),
  path.join(ROOT, "packages/ui/src/runtime"),
  path.join(ROOT, "packages/ui/src/utils"),
  path.join(ROOT, "packages/console/src"), // console 同守卫（目录行格式兼容 zh-CN.ts；测试与 locale 目录自身天然豁免）
];

const CJK = /[\u4e00-\u9fff]/;
const PLACEHOLDER = /\{(\w+)\}/g;

function loadCatalog(file) {
  // 目录文件是「一行一键」的纯字面量（"key": "value"），按行解析，避免依赖 TS 编译产物
  const entries = {};
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    const m = line.match(/^\s*"((?:[^"\\]|\\.)*)"\s*:\s*"((?:[^"\\]|\\.)*)"\s*,?\s*$/);
    if (m) entries[m[1]] = m[2];
  }
  return entries;
}

const problems = [];
function expect(cond, msg) {
  if (!cond) problems.push(msg);
}

/** 1. 目录校验 */
const zh = loadCatalog(path.join(LOCALE_DIR, "zh-CN.ts"));
const en = loadCatalog(path.join(LOCALE_DIR, "en-US.ts"));

const zhKeys = Object.keys(zh).sort();
const enKeys = Object.keys(en).sort();
expect(
  JSON.stringify(zhKeys) === JSON.stringify(enKeys),
  `zh-CN 与 en-US 键集合不一致：zh ${zhKeys.length} 个 / en ${enKeys.length} 个`
);

const ph = (s) => [...s.matchAll(PLACEHOLDER)].map((m) => m[1]).sort();
for (const k of zhKeys) {
  if (CJK.test(en[k])) problems.push(`en-US[${k}] 含中文字符：${en[k]}`);
  expect(
    JSON.stringify(ph(zh[k] ?? "")) === JSON.stringify(ph(en[k] ?? "")),
    `占位符不一致：${k} zh={${ph(zh[k] ?? "")}} en={${ph(en[k] ?? "")}}`
  );
}

/** 2. 裸中文守卫 */
function* walk(dir) {
  for (const name of fs.readdirSync(dir)) {
    const fp = path.join(dir, name);
    const stat = fs.statSync(fp);
    if (stat.isDirectory()) yield* walk(fp);
    else if (/\.(vue|ts)$/.test(name) && !name.endsWith(".spec.ts")) yield fp;
  }
}

/** 文件级豁免：vendored 副本与 protocol 逐字同步（check-protocol-sync 锁死），文案不得本地化 */
const FILE_ALLOW = new Set(["packages/ui/src/runtime/l2-result-schema.ts"]);

const CONSOLE_CALL = /console\.(warn|error|info)/;
const ALLOW_MARKER = /va-i18n-allow/;
/** 目录数据文件（合法中文值），不参与裸中文扫描——仅排除目录本体，locale 模块的代码文件仍扫描 */
const CATALOG_FILE = /(?:^|\/)(zh-CN|en-US)\.ts$/;

/**
 * 字符级剥离 /* ... *​/ 与 <!-- ... --> 块注释：注释字符替换为空格（换行保留），
 * 保证行号不变、只判代码区。字符串字面量里出现块注释开标记的场景本库不存在，
 * 可接受该近似（守卫是烟雾网而非完整解析器）。
 */
function stripBlockComments(text) {
  let out = "";
  let i = 0;
  let state = null; // "block" | "html" | null
  while (i < text.length) {
    if (state === "block") {
      if (text.startsWith("*/", i)) { out += "  "; i += 2; state = null; }
      else { out += text[i] === "\n" ? "\n" : " "; i += 1; }
    } else if (state === "html") {
      if (text.startsWith("-->", i)) { out += "   "; i += 3; state = null; }
      else { out += text[i] === "\n" ? "\n" : " "; i += 1; }
    } else {
      if (text.startsWith("/*", i)) { out += "  "; i += 2; state = "block"; }
      else if (text.startsWith("<!--", i)) { out += "    "; i += 4; state = "html"; }
      else { out += text[i]; i += 1; }
    }
  }
  return out;
}

let scanned = 0;
for (const dir of SRC_DIRS) {
  if (!fs.existsSync(dir)) continue;
  for (const fp of walk(dir)) {
    const rel = path.relative(ROOT, fp);
    if (FILE_ALLOW.has(rel)) continue;
    if (rel.includes("/locale/") && CATALOG_FILE.test(rel)) continue;
    scanned++;
    const rawLines = fs.readFileSync(fp, "utf8").split("\n");
    const lines = stripBlockComments(rawLines.join("\n")).split("\n");
    let inConsoleCall = false; // 跨行 console.warn(...)（含多行模板字符串）豁免态
    lines.forEach((line, i) => {
      if (inConsoleCall) {
        if (line.includes(")")) inConsoleCall = false;
        return; // console 开发警告参数区，不判
      }
      // 去行尾 // 注释（代码 + 尾随中文注释不算裸中文）
      const codeOnly = line.replace(/\/\/.*$/, "");
      // console 调用起始行可能无中文（先判状态再判 CJK，否则跨行调用的豁免态建立不起来）
      if (CONSOLE_CALL.test(codeOnly)) {
        if (!codeOnly.includes(")")) inConsoleCall = true;
        return;
      }
      if (!CJK.test(codeOnly)) return;
      if (codeOnly.trim() === "") return;
      if (ALLOW_MARKER.test(rawLines[i])) return; // 显式豁免标记
      problems.push(`裸中文：${rel}:${i + 1} → ${rawLines[i].trim().slice(0, 80)}`);
    });
  }
}

if (problems.length) {
  console.error(`check-locale 失败（${problems.length} 项）：`);
  for (const p of problems) console.error(`  ✗ ${p}`);
  process.exit(1);
}
console.log(`check-locale 通过：目录 ${zhKeys.length} 键一致；扫描 ${scanned} 个源文件无裸中文。`);
