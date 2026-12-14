#!/usr/bin/env node
/**
 * 发布包内容审查（本地与 CI 同一把尺，0.7.0 发布链门禁）。
 *
 * 用法：node scripts/check-pack.mjs [--json] [--cache <npm cache dir>]
 *   --cache  本机 ~/.npm 权限异常时指定临时缓存目录（CI 不需要）
 *
 * 规则（宁可发布失败，也不要把不该发的东西发出去）：
 *  1. 只审 workspace 内「可发布」包（非 private 且 name 以 @vuagent/ 开头）；
 *  2. 版本一致性：所有可发布包版本必须相同（changesets fixed 组口径）；
 *  3. 禁止内容：node_modules/、.env*、.changeset/、tests/、*.spec.*、coverage/；
 *  4. src/ 默认禁止，仅允许 `src/styles/`（@vuagent/ui 的 files 白名单口径）；
 *  5. 入口存在性：main / exports["."] 指向的文件必须真的在包里；
 *  6. bin：声明的目标文件必须在包里且首行是 shebang（否则安装后不可执行）；
 *  7. console 包（存在时）：必须含 dist/index.html。
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { publishablePackages } from "./lib/workspace-packages.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);
const asJson = args.includes("--json");
const cacheIdx = args.indexOf("--cache");
const npmCache = cacheIdx >= 0 ? args[cacheIdx + 1] : "";

/** npm pack --dry-run --json → 文件清单 */
function packFiles(pkgDir) {
  const argv = ["pack", "--dry-run", "--json"];
  if (npmCache) argv.push("--cache", npmCache);
  const raw = execFileSync("npm", argv, {
    cwd: pkgDir,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, npm_config_loglevel: "silent" },
  });
  const parsed = JSON.parse(raw);
  const first = Array.isArray(parsed) ? parsed[0] : parsed;
  if (!first?.files) throw new Error(`${pkgDir}: npm pack 未返回文件清单`);
  return { files: first.files.map((f) => f.path), size: first.unpackedSize ?? 0, filename: first.filename };
}

const FORBIDDEN = [
  { re: /^node_modules\//, why: "依赖不应随包发布" },
  { re: /(^|\/)\.env(\.|$)/, why: "环境变量文件禁止入库发布" },
  { re: /^\.changeset\//, why: "changesets 元数据不发布" },
  { re: /(^|\/)(tests?|coverage|__tests__)\//, why: "测试与覆盖率产物不发布" },
  { re: /\.(spec|test)\.[cm]?[jt]sx?$/, why: "测试文件不发布" },
];

const problems = [];
/** 工作区内 private:true 的包名——发布产物引用它们就是缺陷（不发布、装不到） */
const privatePackageNames = (() => {
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
  const names = [];
  for (const base of ["packages", "apps"]) {
    const dirPath = path.join(root, base);
    if (!fs.existsSync(dirPath)) continue;
    for (const entry of fs.readdirSync(dirPath)) {
      const pkgPath = path.join(dirPath, entry, "package.json");
      if (!fs.existsSync(pkgPath)) continue;
      const p = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
      if (p.private === true && typeof p.name === "string") names.push(p.name);
    }
  }
  return names;
})();
const warnings = [];
const rows = [];

const packages = publishablePackages(ROOT);
if (packages.length === 0) {
  console.error("✗ 未发现可发布的 @vuagent/* 包（检查 files/private 字段）");
  process.exit(1);
}

const versions = new Set(packages.map((p) => p.pkg.version));
if (versions.size > 1) {
  problems.push(`版本不一致（changesets fixed 组要求同版本）：${[...versions].join(" / ")}`);
}

for (const { dir, rel, pkg } of packages) {
  let packed;
  try {
    packed = packFiles(dir);
  } catch (err) {
    problems.push(`${pkg.name}: npm pack 失败 → ${String(err.message || err).split("\n")[0]}`);
    continue;
  }

  const set = new Set(packed.files);
  for (const file of packed.files) {
    for (const rule of FORBIDDEN) {
      if (rule.re.test(file)) problems.push(`${pkg.name}: 含禁止内容 ${file}（${rule.why}）`);
    }
    if (file.startsWith("src/") && !file.startsWith("src/styles/")) {
      problems.push(`${pkg.name}: 含源码 ${file}（只允许 src/styles/ 白名单）`);
    }
  }

  // 入口存在性：npm 发布时以 publishConfig 覆盖为准（覆盖 "." 与全部子路径导出）
  const entries = new Set();
  const main = pkg.publishConfig?.main ?? pkg.main;
  if (typeof main === "string") entries.add(main);
  const exportsMap = pkg.publishConfig?.exports ?? pkg.exports;
  if (typeof exportsMap === "string") {
    entries.add(exportsMap);
  } else if (exportsMap && typeof exportsMap === "object") {
    for (const sub of Object.values(exportsMap)) {
      if (typeof sub === "string") entries.add(sub);
      else if (sub && typeof sub === "object") {
        for (const v of Object.values(sub)) if (typeof v === "string") entries.add(v);
      }
    }
  }
  for (const entry of entries) {
    const clean = entry.replace(/^\.\//, "");
    if (!set.has(clean)) problems.push(`${pkg.name}: 入口 ${entry} 不在发布内容里`);
  }

  // @vuagent/ui 额外发布校验：sideEffects 须含 **/*.css（样式自足；JS 入口不得标记副作用，
  // 否则消费方 tree-shaking 失效——dist JS 已无 CSS 引用，样式靠显式引入 styles.css）；
  // .d.ts 不应泄露 GlobalComponents
  if (pkg.name === "@vuagent/ui") {
    const sideEffects = Array.isArray(pkg.sideEffects) ? pkg.sideEffects : [];
    const cssCovered = sideEffects.some(
      (s) => typeof s === "string" && (s === "**/*.css" || s.endsWith("/*.css")),
    );
    if (!cssCovered) {
      problems.push(`${pkg.name}: sideEffects 缺少 **/*.css（防组件样式导入被 tree-shake）`);
    }
    const markedJs = sideEffects.filter(
      (s) => typeof s === "string" && (s.endsWith(".js") || s.endsWith(".mjs")),
    );
    if (markedJs.length) {
      problems.push(`${pkg.name}: sideEffects 不应标记 JS 入口（关闭消费方 tree-shaking）：${markedJs.join(", ")}`);
    }
    const leakedDts = packed.files.filter(
      (f) => f.endsWith(".d.ts") && fs.readFileSync(path.join(dir, f), "utf8").includes("GlobalComponents"),
    );
    if (leakedDts.length) {
      problems.push(`${pkg.name}: 以下 .d.ts 泄露 GlobalComponents（skipLibCheck:false 会报错）：${leakedDts.join(", ")}`);
    }
  }

  // 发布产物不得引用 private 工作区包（0.18.0 事故：ui 的 d.ts 保留
  // "@vuagent/stream-domain/stream/sse" —— 消费者 typecheck 撞 TS2307。
  // 私有包不发布，任何形式的 import 都会在消费方解析失败；单轨共享实现必须
  // 走薄委托包装（本地签名）而不是 re-export。）
  const privateNames = [...privatePackageNames];
  if (privateNames.length) {
    const privateImportRe = new RegExp(`from\\s+["'](${privateNames.join("|")})[/"']`);
    const offenders = [];
    for (const file of packed.files) {
      if (!/\.(d\.ts|js|mjs|cjs)$/.test(file)) continue;
      const text = fs.readFileSync(path.join(dir, file), "utf8");
      if (privateImportRe.test(text)) offenders.push(file);
    }
    if (offenders.length) {
      problems.push(
        `${pkg.name}: 发布产物引用 private 工作区包（${privateNames.join(", ")}）——` +
          `消费者安装后解析失败：${offenders.slice(0, 3).join(", ")}${offenders.length > 3 ? " …" : ""}`
      );
    }
  }

  // bin 可执行性
  const bins = typeof pkg.bin === "string" ? { [pkg.name.split("/").pop()]: pkg.bin } : pkg.bin || {};
  for (const [name, target] of Object.entries(bins)) {
    const clean = String(target).replace(/^\.\//, "");
    if (!set.has(clean)) {
      problems.push(`${pkg.name}: bin "${name}" → ${target} 不在发布内容里`);
      continue;
    }
    const abs = path.join(dir, clean);
    const head = fs.existsSync(abs) ? fs.readFileSync(abs, "utf8").split("\n")[0] : "";
    if (!head.startsWith("#!")) problems.push(`${pkg.name}: bin "${name}" 缺 shebang（安装后不可执行）`);
  }

  // console 包形态：入口 + **样式自足**（0.7.0 事故：生产壳忘了引 tokens.css/shell.css，
  // 发布出去的 console 没有 --va-* 令牌 → 全站样式崩坏；这道门禁从打包产物层面兜住）
  if (pkg.name === "@vuagent/console") {
    if (!set.has("dist/index.html")) {
      problems.push("@vuagent/console: 缺 dist/index.html（静态托管入口）");
    }
    const cssFiles = packed.files.filter((f) => f.startsWith("dist/") && f.endsWith(".css"));
    if (cssFiles.length === 0) {
      problems.push("@vuagent/console: 产物里没有任何 CSS（样式未被参与构建）");
    } else {
      const cssText = cssFiles.map((f) => fs.readFileSync(path.join(dir, f), "utf8")).join("\n");
      const missing = [];
      // 设计令牌（tokens.css 的 :root 定义）
      if (!cssText.includes("--va-bg:")) missing.push("设计令牌 --va-bg（tokens.css 未引入）");
      if (!cssText.includes("--va-ink:")) missing.push("设计令牌 --va-ink");
      // console 自身的组件样式（console.css 随 SFC 打包）
      if (!cssText.includes(".va-console")) missing.push("console 组件样式 .va-console");
      // 页面基础样式（shell.css）：必须是为 html/body/#app 建立的满高链，
      // 而不是任意一条 height:100%（后者极易被别的规则误满足）
      if (!/html\s*,\s*body\s*,\s*#app\s*\{[^}]*height:\s*100%/.test(cssText)) {
        missing.push("页面基础样式（shell.css 的 html/body/#app 满高链未引入）");
      }
      if (missing.length > 0) {
        problems.push(`@vuagent/console: 产物样式不自足 → 缺 ${missing.join("、")}`);
      }
    }
  }
  if (packed.size > 8 * 1024 * 1024) {
    warnings.push(`${pkg.name}: 包体 ${(packed.size / 1048576).toFixed(1)} MB，确认是否预期`);
  }

  rows.push({
    name: pkg.name,
    version: pkg.version,
    dir: rel,
    files: packed.files.length,
    sizeMB: +(packed.size / 1048576).toFixed(2),
    tarball: packed.filename,
  });
}

if (asJson) {
  console.log(JSON.stringify({ ok: problems.length === 0, packages: rows, problems, warnings }, null, 2));
} else {
  console.log("发布包内容审查：");
  for (const r of rows) {
    console.log(`  ✓ ${r.name}@${r.version}  ${String(r.files).padStart(4)} 个文件 / ${r.sizeMB} MB  (${r.dir})`);
  }
  for (const w of warnings) console.log(`  ⚠ ${w}`);
  for (const p of problems) console.error(`  ✗ ${p}`);
  console.log(
    problems.length === 0
      ? `\n✓ 通过（${rows.length} 个包，版本 ${[...versions].join(",")}）`
      : `\n✗ ${problems.length} 项问题`
  );
}

process.exit(problems.length === 0 ? 0 : 1);
