#!/usr/bin/env node
/**
 * i18n 防抄写漂移校验（一次性验证脚本，不入 CI）。
 *
 * 从 git HEAD 提取迁移前源码里所有含中文的字符串/模板字面量，按 ${...} 插值切段；
 * 逐段（含中文的段）要求能在 packages/cli/src/locale/zh-CN.ts 的某个值中找到。
 * 找不到 ⇒ 迁移时抄写漂移（漏迁/改字），exit 1。
 * 注：跳过注释内的中文（用 ts-morph 太重，这里按行剥 // 与 /** *\/ 后再取字面量）。
 */
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const files = [
  "packages/cli/src/main.ts",
  "packages/cli/src/commands/doctor.ts",
  "packages/cli/src/commands/backup.ts",
  "packages/cli/src/commands/export-import.ts",
  "packages/cli/src/commands/migrate.ts",
  "packages/cli/src/commands/prune.ts",
  "packages/cli/src/lib/db.ts",
  "packages/cli/src/lib/lock.ts",
];

const cjk = /[\u4e00-\u9fff]/;

function stripComments(src) {
  // 逐字符状态机剥注释（保护字符串内容）
  let out = "";
  let i = 0;
  let state = "code"; // code | line | block | s | t | d
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    if (state === "code") {
      if (c === "/" && n === "/") { state = "line"; i += 2; continue; }
      if (c === "/" && n === "*") { state = "block"; i += 2; continue; }
      if (c === "'") { state = "s"; out += c; i++; continue; }
      if (c === '"') { state = "d"; out += c; i++; continue; }
      if (c === "`") { state = "t"; out += c; i++; continue; }
      out += c; i++; continue;
    }
    if (state === "line") { if (c === "\n") { state = "code"; out += c; } i++; continue; }
    if (state === "block") { if (c === "*" && n === "/") { state = "code"; i += 2; } else i++; continue; }
    if (state === "s") { if (c === "\\") { out += src.slice(i, i + 2); i += 2; continue; } if (c === "'") state = "code"; out += c; i++; continue; }
    if (state === "d") { if (c === "\\") { out += src.slice(i, i + 2); i += 2; continue; } if (c === '"') state = "code"; out += c; i++; continue; }
    if (state === "t") { if (c === "\\") { out += src.slice(i, i + 2); i += 2; continue; } if (c === "`") state = "code"; out += c; i++; continue; }
  }
  return out;
}

function extractCjkLiterals(strippedSrc) {
  const literals = [];
  const re = /"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`/g;
  let m;
  while ((m = re.exec(strippedSrc))) {
    const raw = m[1] ?? m[2] ?? m[3] ?? "";
    if (!cjk.test(raw)) continue;
    literals.push(raw);
  }
  return literals;
}

function unescapeTs(raw) {
  // 只关心校验所需的常见转义：\n、\`、\"、\'、\\、\$
  return raw
    .replace(/\\n/g, "\n")
    .replace(/\\`/g, "`")
    .replace(/\\"/g, '"')
    .replace(/\\'/g, "'")
    .replace(/\\\$/g, "$")
    .replace(/\\\\/g, "\\");
}

// 1) 收集 zh 目录值
const zhSrc = readFileSync(join(root, "packages/cli/src/locale/zh-CN.ts"), "utf8");
const zhValues = [];
{
  const re = /"((?:[^"\\]|\\.)+)":\s*/g; // 键（不校验键本身，只取值文本）
  // 更直接：按 "c.xxx": <value> 的取值行抓取模板串或字符串
  const valRe = /"c\.[A-Za-z.]+":\s*(?:"((?:[^"\\]|\\.)*)"|`((?:[^`\\]|\\.)*)`)/g;
  let m;
  while ((m = valRe.exec(zhSrc))) {
    zhValues.push(unescapeTs(m[1] ?? m[2] ?? ""));
  }
}
if (zhValues.length === 0) {
  console.error("zh-CN.ts 未解析到任何值——解析器失效");
  process.exit(2);
}
const zhAll = zhValues.join("\n\u2402\n"); // \u2402 分隔符防跨值误拼

// 2) 逐文件取旧字面量并校验
// 校验粒度 = 行（新增文档行如 --lang 不会打断其余行的逐字比对）；
// 段内残留的插值 token（嵌套模板切分伪影）先剥掉再比。
const INTERP = /\$\{(?:[^{}]|\{[^{}]*\})*\}/g;
let missing = 0;
for (const f of files) {
  const old = execSync(`git show HEAD:${f}`, { cwd: root, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
  const literals = extractCjkLiterals(stripComments(old));
  for (const lit of literals) {
    const segments = lit.split(/\$\{(?:[^{}]|\{[^{}]*\})*\}/).map(unescapeTs);
    for (const seg of segments) {
      for (const line of seg.split("\n")) {
        if (!cjk.test(line)) continue;
        const text = line.replace(INTERP, "").replace(/\$\{[^}]*$/g, "").trim();
        if (!cjk.test(text)) continue; // 整行只剩插值 token，无实义中文
        if (!zhAll.includes(text)) {
          missing++;
          console.log(`MISS [${f}] 行: ${JSON.stringify(text)}`);
          console.log(`      原字面量: ${JSON.stringify(unescapeTs(lit))}`);
        }
      }
    }
  }
  console.log(`ok  ${f}: ${literals.length} 个中文字面量已核对`);
}

if (missing > 0) {
  console.error(`\n✗ ${missing} 个片段未在 zh-CN 目录中找到（抄写漂移或漏迁）`);
  process.exit(1);
}
console.log(`\n✓ 全部旧中文字面量的文本段均在 zh-CN 目录中逐字保留（${zhValues.length} 个键）`);
