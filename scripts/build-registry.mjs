#!/usr/bin/env node
/**
 * 生成 shadcn-vue registry JSON（packages/ui/registry/）。
 * 每个组件目录一条 item：SFC 内联 CSS（保持"单文件拷贝"体验）+ types.ts + useXxx.ts + context.ts/store.ts。
 * 用法：pnpm registry
 *
 * 自包含分发（TASK-009）：
 *   - 共享 composables/utils：内联进使用它的文件（去 export、递归解析依赖闭包、命名冲突守卫）
 *   - 组件间依赖（../<slug>/）：自动检测并与 meta deps 合并写入 registryDependencies
 *   - 构建期自包含断言：任何未携带且未声明的相对引用直接构建失败（scripts/registry-rules.mjs）
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { components } from "../meta/components.mjs";
import { collectRelativeSpecs, normalizeJoin } from "./registry-rules.mjs";
import { checkItemSelfContainment, NAMED_IMPORT_RE, NAMED_IMPORT_ANY_RE } from "./registry-rules.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const UI_SRC = path.join(ROOT, "packages/ui/src");

// P1-S3/S6 单轨反转（console 能力下沉）：sse/delta-buffer 实现已迁 stream-domain，
// ui 源文件是 re-export 桥——registry 条目是外部 shadcn 拷贝的独立产物，必须内嵌
// **实现源**（两文件均为零依赖纯函数，自包含；re-export 的跨包 import 在宿主解析不了）。
const REDIRECTED_SOURCES = {
  "runtime/sse.ts": "../../stream-domain/src/stream/sse.ts",
  "runtime/useDeltaBuffer.ts": "../../stream-domain/src/stream/delta-buffer.ts",
};
const PRIVATE_PACKAGE_IMPORT_RE = /from ["']@vuagent\/(stream-domain|workbench-ui)[/"']/;
function readUiSource(rel) {
  const redirect = REDIRECTED_SOURCES[rel];
  const src = fs.readFileSync(path.join(UI_SRC, redirect ?? rel), "utf8");
  // 守卫不变式（评审 O8）：registry 条目是外部 shadcn 拷贝的独立产物——内嵌
  // private 包 import 语句会让拷贝即编译失败（7dcd5d9 修复的同类问题升格为不变式）
  if (PRIVATE_PACKAGE_IMPORT_RE.test(src)) {
    throw new Error(`[registry] ${rel} 内嵌 private 包（stream-domain/workbench-ui）import——改用 REDIRECTED_SOURCES 指向实现源`);
  }
  return src;
}
const COMPONENTS_SRC = path.join(UI_SRC, "components");
const OUT_DIR = path.join(ROOT, "packages/ui/registry");

fs.mkdirSync(OUT_DIR, { recursive: true });

/**
 * 内联 SFC 的 `<style src="./X.css">`，并**补齐全库共享样式**，使单文件拷贝自带全部规则。
 *
 * 三个共享样式族（源码里由 `packages/ui/src/index.ts` 全局注册，不属于任何组件）：
 * - button.css：`.va-act` 基类与变体（组件模板里直接写 class 使用）
 * - motion.css：`.va-enter-*` / `.va-copy*` / `.va-spotlight` / `.va-shake` 等动效工具类
 * - surface.css：`.va-glass` / `.va-noise` 表面工具类
 *
 * 补齐方式刻意用「**追加独立 `<style>` 块**」而不是「塞进第一个块」：
 * - 组件可能是 `<style scoped>`（无 src 块，也没有裸 `<style>`）——旧实现因此静默漏掉，
 *   `data-table` 拷出后 `.va-act--ghost` 的「加一行」按钮就是无样式裸按钮；
 * - 共享文件是**全局类**，放进 scoped 块会被编译成 `.va-act[data-v-x]`，语义就变了。
 * 独立、非 scoped 的块与库内行为一致（全库唯一的全局注册点仍然是 index.ts）。
 */
const BUTTON_BASE = path.join(ROOT, "packages/ui/src/styles/button.css");
const MOTION_BASE = path.join(ROOT, "packages/ui/src/styles/motion.css");
const SURFACE_BASE = path.join(ROOT, "packages/ui/src/styles/surface.css");
const MOTION_UTILITY_RE = /\b(va-enter-[\w-]+|va-exit-[\w-]+|va-crossfade|va-fade-in|va-copy[\w-]*|va-spotlight|va-shake)\b/;
const SURFACE_UTILITY_RE = /\b(va-glass|va-noise)\b/;

/**
 * 该族类名是否出现在组件里（**全文件扫描**，含 CSS 与注释）。
 *
 * 刻意不缩小到模板：类名可能是运行期动态加的——`spotlight-card` 经 `useSpotlight`
 * 组合式函数在 JS 里拼 `va-spotlight`，模板里一个字都没有。扫全文件会「多带几 KB」，
 * 扫模板会「静默漏掉」，后者是 0.12.1 这类事故的唯一可接受方向的反面。
 */
function usesSharedFamily(sfcContent, re) {
  return re.test(sfcContent);
}

function inlineCss(sfcContent, dir) {
  // ① 内联组件自己的 CSS（允许 scoped / module 等属性，属性原样保留）
  let out = sfcContent.replace(
    /<style([^>]*?)\ssrc="\.\/([^"]+?)\.css"([^>]*)><\/style>/g,
    (_m, pre, cssName, post) =>
      `<style${pre}${post}>\n${fs.readFileSync(path.join(dir, `${cssName}.css`), "utf8").trim()}\n</style>`,
  );

  // ② 追加共享样式族（独立 unscoped 块，见上方注释的取舍）
  const shared = [];
  if (usesSharedFamily(out, /\bva-act\b/)) shared.push(["按钮基类（自动附带，源码中来自全局 button.css）", BUTTON_BASE]);
  if (usesSharedFamily(out, MOTION_UTILITY_RE)) shared.push(["动效工具类（自动附带，源码中来自全局 motion.css）", MOTION_BASE]);
  if (usesSharedFamily(out, SURFACE_UTILITY_RE)) shared.push(["表面工具类（自动附带，源码中来自全局 surface.css）", SURFACE_BASE]);
  for (const [label, file] of shared) {
    const css = fs.readFileSync(file, "utf8").trim();
    if (out.includes(css)) continue; // 组件自己已内联过（幂等）
    out += `\n\n<style>\n/* ${label} */\n${css}\n</style>`;
  }
  return out;
}

/** 目录内随组件携带的附加 ts 文件（types / composable / context / store） */
function extraFiles(dir) {
  return fs.readdirSync(dir).filter((f) => {
    if (!f.endsWith(".ts")) return false;
    if (f === "index.ts") return false; // 出口文件不随单文件拷贝分发
    return true;
  });
}

/** 从组件源码 import 自动检测外部 npm 依赖（排除 vue / 相对路径 / @vuagent 内部包），写入 dependencies */
function externalDeps(files) {
  const pkgs = new Set();
  for (const f of files) {
    const src = String(f.content);
    for (const m of src.matchAll(/from\s+["']([^"']+)["']|import\s+["']([^"']+)["']/g)) {
      const spec = m[1] ?? m[2];
      if (spec.startsWith(".") || spec === "vue" || spec.startsWith("vue/") || spec.startsWith("@vuagent/")) continue;
      pkgs.add(spec.split("/").slice(0, spec.startsWith("@") ? 2 : 1).join("/"));
    }
  }
  return [...pkgs];
}

/* ==========================================================================
   共享 composables/utils 内联（TASK-009）
   ========================================================================== */

/** POSIX 语义的 dir + 相对说明符 拼接归一 */
function normalizeRel(dir, spec) {
  const parts = [];
  for (const seg of `${dir}/${spec}`.split("/")) {
    if (seg === "." || seg === "") continue;
    if (seg === "..") parts.pop();
    else parts.push(seg);
  }
  return parts.join("/");
}

/** 去掉声明式 export 前缀：内联进宿主文件后不暴露共享模块的公共面 */
function stripExports(src) {
  return src.replace(/^export\s+(?=(?:async\s+)?(?:function|const|type|interface|class)\b)/gm, "");
}

/**
 * 加载共享模块及其相对依赖闭包（DFS 后序：依赖在先）。
 * 返回 [{ rel, src }]；闭包内部的相对 import 行会被剥离（符号由闭包内相邻块提供），
 * vue 等外部 import 原样保留。
 */
function loadSharedClosure(rel, visited = new Set(), order = []) {
  if (visited.has(rel)) return order;
  visited.add(rel);
  const full = path.join(UI_SRC, `${rel}.ts`);
  if (!fs.existsSync(full)) throw new Error(`[registry] 共享模块不存在：src/${rel}.ts`);
  const src = fs.readFileSync(full, "utf8");
  const internalDeps = [];
  for (const m of src.matchAll(NAMED_IMPORT_RE)) {
    const spec = m[2];
    if (spec.startsWith("./") || spec.startsWith("../")) {
      internalDeps.push(normalizeRel(path.posix.dirname(rel), spec));
    }
  }
  for (const dep of internalDeps) loadSharedClosure(dep, visited, order);
  // 剥离闭包内部相对 import（依赖已在闭包中就地提供），保留 vue 等外部 import
  const stripped = src.replace(NAMED_IMPORT_RE, (m, _typeKw, spec) => (spec.startsWith(".") ? "" : m));
  order.push({ rel, src: stripped });
  return order;
}

const DECL_RE = /\b(?:function|const|let|var|type|interface|class)\s+([A-Za-z0-9_$]+)/g;
const SHARED_SPEC_RE = /^(\.\.\/\.\.\/)(composables|utils)\/([A-Za-z0-9_-]+)$/;

/** 拆出 import 语句花括号内的成员原始串（保留 "type X" 前缀） */
function importMembers(stmt) {
  return stmt.replace(/^import\s+(?:type\s+)?\{/, "").replace(/\}\s*from\s*["'][^"']+["'];?$/, "")
    .split(",").map((s) => s.trim()).filter(Boolean);
}

/**
 * 把文件内容中的共享 composables/utils import 替换为内联代码。
 * 仅处理 ../../composables|utils 说明符；其余相对引用（组件间依赖）原样保留，
 * 由 registryDependencies 声明。无共享依赖时原样返回。
 *
 * 内联规约（TASK-009）：
 *   - chunk 间外部 import（vue 等）与消费文件既有 import 合并，统一前置，防重复声明
 *   - chunk 模块私有声明加确定性后缀 __vaN，防多 chunk 撞名（如 wordDiff/lineDiff 各自的 MAX_DP_CELLS）
 *   - chunk 的导出名保持原名（消费文件与跨 chunk 引用它们）；重名即构建失败
 */
function inlineSharedModules(content, label) {
  if (!content.includes("../../")) return content;
  const closures = new Map(); // rel -> [{rel, src}]
  let out = content.replace(NAMED_IMPORT_RE, (m, _typeKw, spec) => {
    const mm = spec.match(SHARED_SPEC_RE);
    if (!mm) return m;
    const rel = `${mm[2]}/${mm[3]}`;
    if (!closures.has(rel)) closures.set(rel, loadSharedClosure(rel));
    return ""; // 移除原 import 行，符号由内联块提供
  });
  if (closures.size === 0) return content;

  // 命名冲突守卫：共享导出名不得与消费文件既有声明撞名
  const sharedNames = new Set();
  for (const closure of closures.values()) {
    for (const { src } of closure) {
      for (const m of src.matchAll(/^export\s+(?:async\s+)?(?:function|const|type|interface|class)\s+([A-Za-z0-9_$]+)/gm)) {
        sharedNames.add(m[1]);
      }
    }
  }
  for (const m of out.matchAll(DECL_RE)) {
    if (sharedNames.has(m[1])) {
      throw new Error(`[registry] ${label}：内联共享模块导出名 "${m[1]}" 与消费文件既有声明冲突，请改名后重试`);
    }
  }

  // 合并消费文件与全部 chunk 的外部 import → 统一前置（消费文件成员在前，chunk 新增成员在后）
  const importsByModule = new Map(); // module -> members[]（保序去重）
  for (const m of out.matchAll(NAMED_IMPORT_ANY_RE)) {
    if (m[2].startsWith(".")) continue;
    const list = importsByModule.get(m[2]) ?? [];
    for (const mem of importMembers(m[0])) if (!list.includes(mem)) list.push(mem);
    importsByModule.set(m[2], list);
  }
  const chunks = [];
  let chunkSeq = 0;
  for (const closure of closures.values()) {
    for (const { rel, src } of closure) {
      chunkSeq += 1;
      // 顶层声明分类：导出名保持原名，私有名加后缀 __vaN
      const exported = new Set();
      for (const m of src.matchAll(/^export\s+(?:async\s+)?(?:function|const|type|interface|class)\s+([A-Za-z0-9_$]+)/gm)) {
        exported.add(m[1]);
      }
      const topLevel = new Set();
      for (const m of src.matchAll(/^(?:export\s+)?(?:async\s+)?(?:function|const|let|var|type|interface|class)\s+([A-Za-z0-9_$]+)/gm)) {
        topLevel.add(m[1]);
      }
      let body = stripExports(src);
      for (const name of topLevel) {
        if (exported.has(name)) continue;
        body = body.replace(new RegExp(`\\b${name}\\b`, "g"), `${name}__va${chunkSeq}`);
      }
      // chunk 自身的外部 import 剥离并并入合并清单
      body = body.replace(NAMED_IMPORT_ANY_RE, (m, _typeKw, spec) => {
        if (spec.startsWith(".")) return ""; // 闭包内相对引用已剥离，防御性兜底
        const list = importsByModule.get(spec) ?? [];
        for (const mem of importMembers(m)) if (!list.includes(mem)) list.push(mem);
        importsByModule.set(spec, list);
        return "";
      });
      chunks.push(`/* ── 内联自 @vuagent/ui src/${rel}.ts（registry 单文件拷贝自包含） ── */\n${body.trim()}`);
    }
  }
  // 移除消费文件既有的外部 import 行（已并入合并清单），其余内容原样
  out = out.replace(NAMED_IMPORT_ANY_RE, (m, _typeKw, spec) => (spec.startsWith(".") ? m : ""));
  const importLines = [...importsByModule.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([mod, members]) => `import { ${members.join(", ")} } from "${mod}";`)
    .join("\n");
  return `${importLines}\n\n${out.trim()}\n\n${chunks.join("\n\n")}\n`;
}

/** .vue 文件只内联 <script> 块（不能把 TS 代码追加到 template/style 之后） */
function inlineSharedIntoFile(fileName, content) {
  if (fileName.endsWith(".vue")) {
    return content.replace(/(<script[^>]*>)([\s\S]*?)(<\/script>)/, (_m, open, body, close) => open + inlineSharedModules(body, fileName) + close);
  }
  return inlineSharedModules(content, fileName);
}

/* ==========================================================================
   组件间依赖自动检测（../<slug>/... → registryDependencies）
   ========================================================================== */

function detectCrossComponentDeps(files, selfName) {
  const slugs = new Set();
  for (const f of files) {
    // 解析后匹配（而非裸说明符正则）：同时覆盖 ../<slug>/、../locale（i18n 共享条目）、
    // 携带 runtime 对 ../ui/components/<slug>/ 的引用（0a 归一后同型）与 skeletons 两级上跳
    const dirOf = f.target.split("/").slice(0, -1).join("/");
    for (const m of f.content.matchAll(NAMED_IMPORT_RE)) {
      if (!m[2].startsWith("..")) continue;
      let resolved = normalizeJoin(dirOf, m[2]).replace(/\.js$/, ".ts");
      const nested = resolved.match(/^(.*)\/ui\/components\/([a-z0-9-]+)\/(.*)$/);
      if (nested) resolved = `${nested[1]}/ui/${nested[2]}/${nested[3]}`;
      const rm = resolved.match(/^components\/ui\/([a-z0-9-]+)(?:\/|$)/);
      if (rm && rm[1] !== selfName && rm[1] !== "ui") slugs.add(rm[1]);
    }
  }
  return [...slugs];
}

const items = [];
for (const c of components) {
  const dir = path.join(COMPONENTS_SRC, c.dir);
  if (!fs.existsSync(dir)) {
    console.error(`✗ 目录不存在：${dir}`);
    process.exitCode = 1;
    continue;
  }

  const files = [];
  for (const f of fs.readdirSync(dir)) {
    if (f.endsWith(".css")) continue; // 已内联
    // index.ts 随条目携带：组件可能被其他组件以裸 barrel（../progress-tracker）引用，
    // 不携带会导致宿主拷贝断链（TASK-009）
    const full = path.join(dir, f);
    const relInComponents = path.relative(UI_SRC, full).replaceAll("\\", "/");
    let content = readUiSource(relInComponents);
    content = inlineSharedIntoFile(f, content); // 共享 composables/utils 内联（TASK-009）
    // locale（i18n 共享条目）说明符按目标布局改写：src/components/<dir>/VaXxx.vue 的
    // "../../locale" 在拷贝布局（components/ui/<slug>/）下解析为 ../locale（components/ui/locale/）。
    // 不内联（目录含 zh/en 两份全量文案，每组件内联将膨胀 ~31KB × 80 条目）；由 locale
    // 条目独立分发，registryDependencies 自动并入（detectCrossComponentDeps 解析后匹配）。
    // 带定界匹配（裸 `"../../locale"` 或路径前缀 `"../../locale/`），避免误伤 "../../localeXyz" 类形状
    content = content.replaceAll('"../../locale"', '"../locale"');
    content = content.replaceAll('"../../locale/', '"../locale/');
    if (f.endsWith(".vue")) content = inlineCss(content, dir);
    files.push({
      path: `components/ui/${c.slug}/${f}`,
      type: "registry:ui",
      target: `components/ui/${c.slug}/${f}`,
      content,
    });
  }

  // 注册即渲染（B+）：../../runtime/* 引用递归携带（target = components/ui/runtime/...，
  // 与条目内相对解析路径一致）。runtime 闭包自身的共享 composables/utils 继续内联；
  // 其 ../components/* 引用经 detectCrossComponentDeps 自动并入 registryDependencies。
  const carriedComponentDeps = new Set();
  {
    const carriedTargets = new Set(files.map((f) => f.target));
    const queue = [];
    const enqueueFrom = (content, fromDir) => {
      for (const spec of collectRelativeSpecs(content)) {
        const resolved = normalizeJoin(fromDir, spec);
        if (resolved.startsWith("components/runtime/") && !carriedTargets.has(resolved)) {
          queue.push({ resolved, spec, fromDir });
        }
      }
    };
    for (const f of files) enqueueFrom(f.content, f.target.split("/").slice(0, -1).join("/"));
    while (queue.length > 0) {
      const { resolved, spec, fromDir } = queue.shift();
      // TS 源 + ESM .js 说明符/无扩展名说明符：统一归一到 .ts 落盘（target 与 srcRel
      // 同口径归一——否则无扩展名 import 会产出无扩展名 target，与 .js 说明符的
      // target 内容重复且安装产物出现无后缀文件）。
      // target 保持 components/ 前缀（与两级上跳 import 的解析路径一致）
      let srcRel = resolved.replace(/^components\//, "").replace(/\.js$/, ".ts");
      if (!/\.(ts|vue)$/.test(srcRel)) srcRel += ".ts";
      let target = resolved.replace(/\.js$/, ".ts");
      if (!/\.(ts|vue)$/.test(target)) target += ".ts";
      if (carriedTargets.has(target) || carriedTargets.has(resolved)) continue;
      const full = path.join(UI_SRC, srcRel);
      if (!fs.existsSync(full)) continue; // 非文件引用（目录 index 兜底由跨组件检测处理）
      let content = readUiSource(srcRel);
      // runtime 自身对组件目录的引用按目标布局改写：../components/x → ../ui/components/x
      // （runtime 携带在 components/runtime/，组件条目在 components/ui/<slug>/）
      for (const m of content.matchAll(NAMED_IMPORT_RE)) {
        const cm = m[2].match(/^\.\.\/components\/([a-z0-9-]+)\//);
        if (cm) carriedComponentDeps.add(cm[1]);
      }
      content = content.replaceAll('"../components/', '"../ui/components/');
      // locale 引用同口径改写：../locale[/...] → ../ui/locale[/...]、../../locale/ → ../../ui/locale/
      //（skeletons 多一层目录；改写后从 components/runtime[/skeletons]/ 解析到 locale 条目 target）
      content = content.replaceAll('"../locale"', '"../ui/locale"');
      content = content.replaceAll('"../locale/', '"../ui/locale/');
      content = content.replaceAll('"../../locale/', '"../../ui/locale/');
      content = inlineSharedIntoFile(path.basename(srcRel), content);
      if (srcRel.endsWith(".vue")) content = inlineCss(content, path.dirname(full));
      files.push({ path: target, type: "registry:ui", target, content });
      carriedTargets.add(target);
      enqueueFrom(content, target.split("/").slice(0, -1).join("/"));
    }
  }

  // registryDependencies = meta 声明 ∪ 自动检测的组件间 import
  const detected = detectCrossComponentDeps(files, c.slug);
  const declared = c.deps ?? [];
  // locale 是共享基建条目（非组件），依赖自动并入即可，不提示同步 meta；
  // runtime 携带闭包引入的组件依赖（carriedComponentDeps）历史上不走 meta 声明，同样不提示
  const missingInMeta = detected.filter(
    (d) => !declared.includes(d) && d !== "locale" && !carriedComponentDeps.has(d)
  );
  if (missingInMeta.length) {
    console.warn(`⚠ ${c.slug}：检测到 meta deps 未声明的组件间依赖 ${missingInMeta.join(", ")}（已自动写入 registryDependencies，建议同步 meta/components.mjs）`);
  }
  const registryDependencies = [...new Set([...declared, ...detected, ...carriedComponentDeps])].map((d) => `@vuagent/${d}`);

  const item = {
    $schema: "https://shadcn-vue.com/schema/registry-item.json",
    name: c.slug,
    title: c.title,
    description: c.desc,
    type: "registry:ui",
    dependencies: externalDeps(files),
    // 组件间依赖（如 StepperForm → ProgressTracker）：宿主 add 时自动拉取
    registryDependencies,
    docs: c.props.map((p) => `- \`${p.name}\` (${p.type}${p.default ? `，默认 ${p.default}` : ""})：${p.desc}`).join("\n"),
    files,
  };

  // 构建期自包含断言：任何未携带且未声明的相对引用直接构建失败
  const problems = checkItemSelfContainment(item);
  if (problems.length) {
    console.error(`✗ ${c.slug}.json 自包含校验失败：\n` + problems.map((p) => `    ${p}`).join("\n"));
    process.exit(1);
  }

  fs.writeFileSync(path.join(OUT_DIR, `${c.slug}.json`), `${JSON.stringify(item, null, 2)}\n`);
  items.push({ name: c.slug, title: c.title, description: c.desc, type: "registry:ui" });
  const depNote = [...item.dependencies, ...item.registryDependencies];
  console.log(`✓ registry/${c.slug}.json（${files.length} 个文件${depNote.length ? ` · 依赖 ${depNote.join(", ")}` : ""}）`);
}

/* 独立样式包条目：为 shadcn-vue 单文件拷贝通道补齐亮暗双主题 tokens、主题（skin）覆盖层与可选基础画布样式 */
const tokensCss = fs.readFileSync(path.join(UI_SRC, "styles/tokens.css"), "utf8");
const baseCss = fs.readFileSync(path.join(UI_SRC, "styles/base.css"), "utf8");
const skinsCss = fs.readFileSync(path.join(UI_SRC, "styles/skins.css"), "utf8");
const tokensItem = {
  $schema: "https://shadcn-vue.com/schema/registry-item.json",
  name: "tokens",
  title: "Design Tokens & Base Canvas",
  description: "Vuagent 亮暗双主题设计令牌（--va-*）、主题（skin）覆盖层与可选画布基准样式，支持 [data-theme=\"dark\"] 与 .dark。",
  type: "registry:style",
  dependencies: [],
  registryDependencies: [],
  docs: "在应用入口引入 `styles/va-tokens.css`（及可选 `styles/va-skins.css`、`styles/va-base.css`）：tokens.css 在前、skins.css 在后，根节点切换 `data-theme=\"dark\"`/`.dark` 与 `data-skin=\"porcelain|ink|sakura\"` 即可（Calm 默认无需属性）。",
  files: [
    { path: "styles/va-tokens.css", type: "registry:file", target: "styles/va-tokens.css", content: tokensCss },
    { path: "styles/va-skins.css", type: "registry:file", target: "styles/va-skins.css", content: skinsCss },
    { path: "styles/va-base.css", type: "registry:file", target: "styles/va-base.css", content: baseCss },
  ],
};
fs.writeFileSync(path.join(OUT_DIR, "tokens.json"), `${JSON.stringify(tokensItem, null, 2)}\n`);
items.push({ name: tokensItem.name, title: tokensItem.title, description: tokensItem.description, type: tokensItem.type });
console.log("✓ registry/tokens.json（3 个文件）");

/* i18n 共享条目（i18n-plan §3.1）：locale 目录独立分发，组件条目经 registryDependencies 引用。
 * 不做每组件内联（zh/en 两份全量目录 ~48KB，×80 条目将膨胀数 MB）；单条目分发零膨胀。 */
const localeFiles = ["index.ts", "useVaCopy.ts", "VaLocaleProvider.ts", "zh-CN.ts", "en-US.ts"].map((f) => {
  const content = fs.readFileSync(path.join(UI_SRC, "locale", f), "utf8");
  return { path: `components/ui/locale/${f}`, type: "registry:ui", target: `components/ui/locale/${f}`, content };
});
const localeItem = {
  $schema: "https://shadcn-vue.com/schema/registry-item.json",
  name: "locale",
  title: "Locale (i18n)",
  description: "文案目录与 VaLocaleProvider/useVaCopy 基建：默认 zh-CN，宿主可整体切换 en-US 或按键覆盖；缺失键回退 zh-CN。",
  type: "registry:ui",
  dependencies: [],
  registryDependencies: [],
  docs: "拷贝本条目后在应用根节点挂载 <VaLocaleProvider :messages=\"enUS\"> 切换语言；组件内经 useVaCopy().t(key, params) 取词，支持 {name} 命名占位符。",
  files: localeFiles,
};
{
  const problems = checkItemSelfContainment(localeItem);
  if (problems.length) {
    console.error(`✗ locale.json 自包含校验失败：\n` + problems.map((p) => `    ${p}`).join("\n"));
    process.exit(1);
  }
}
fs.writeFileSync(path.join(OUT_DIR, "locale.json"), `${JSON.stringify(localeItem, null, 2)}\n`);
items.push({ name: localeItem.name, title: localeItem.title, description: localeItem.description, type: localeItem.type });
console.log(`✓ registry/locale.json（${localeFiles.length} 个文件）`);

const index = {
  $schema: "https://shadcn-vue.com/schema/registry.json",
  name: "@vuagent",
  homepage: "https://hellotombruce.github.io/vuagent",
  items,
};
fs.writeFileSync(path.join(OUT_DIR, "index.json"), `${JSON.stringify(index, null, 2)}\n`);
console.log(`\n${items.length} 条 item 写入 packages/ui/registry/（含 index.json）`);
console.log(`宿主使用：在 components.json 注册 {"@vuagent": "https://hellotombruce.github.io/vuagent/r/{name}.json"} 后 npx shadcn-vue add @vuagent/<name>`);
