#!/usr/bin/env node
/**
 * 展示完整性门禁：**manifest ↔ demo 文件双向校验**。
 *
 * 为什么需要它：展示壳的 demo 由 import.meta.glob 自动收集，好处是新增组件不用改映射表，
 * 代价是「漏写 demo」不会报错、只会静默少一块——与 0.7.0「包能装但样式崩」是同一类失败
 * （没人看的地方就会烂）。所以把覆盖做成 CI 卡口：
 *
 *   1. meta/components.mjs 里每个 slug 必须有 demos/<slug>.vue；
 *   2. 每个 demo 文件必须对应 manifest 条目（孤儿 demo 会误导维护者）；
 *   3. meta/hooks.mjs 里每个 hook 必须有 hooks/<name>.vue（同样双向）；
 *   4. 每个组件的 category 必须存在于 categories（分类口径唯一），id/label/slug 不重复；
 *   5. hook 的 kind 必须是已知三种；
 *   6. demo 模板里用到的 <VaXxx> 必须在 packages/ui 的公开导出里——Vue 对未知标签
 *      是**静默**渲染成自定义元素的，拼错组件名不会报错，只会在页面上少一块。
 *
 * 用法：pnpm showcase:check（CI 与本地同一把尺）
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { categories, components } from "../meta/components.mjs";
import { hooks } from "../meta/hooks.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const DEMO_DIR = path.join(ROOT, "apps/playground/src/showcase/demos");
const HOOK_DIR = path.join(ROOT, "apps/playground/src/showcase/hooks");

/** 目录下的 .vue 文件 → 名字集合（无目录时视为空，交由下面的 missing 报错暴露） */
function vueNames(dir) {
  if (!fs.existsSync(dir)) return new Set();
  return new Set(
    fs
      .readdirSync(dir)
      .filter((f) => f.endsWith(".vue"))
      .map((f) => f.slice(0, -".vue".length)),
  );
}

const demoFiles = vueNames(DEMO_DIR);
const hookFiles = vueNames(HOOK_DIR);
const problems = [];

/** packages/ui 公开导出的名字（从 index.ts 抓，含 `X as Y` 的别名） */
const UI_INDEX = path.join(ROOT, "packages/ui/src/index.ts");
const exportedNames = new Set(
  [...fs.readFileSync(UI_INDEX, "utf8").matchAll(/\b(Va[A-Z][A-Za-z0-9]*)\b/g)].map((m) => m[1]),
);

const KNOWN_HOOK_KINDS = new Set(["shared", "component", "runtime"]);

const seenCategories = new Set();
for (const c of categories) {
  if (seenCategories.has(c.id)) problems.push(`分类 id 重复：${c.id}`);
  seenCategories.add(c.id);
  if (!c.label || !c.hint) problems.push(`分类 ${c.id} 缺 label/hint`);
}

const categoryLabels = new Set(categories.map((c) => c.label));
const seenSlugs = new Set();
for (const c of components) {
  if (seenSlugs.has(c.slug)) problems.push(`组件 slug 重复：${c.slug}`);
  seenSlugs.add(c.slug);
}
const slugs = new Set(components.map((c) => c.slug));
const hookNames = new Set(hooks.map((h) => h.name));

for (const c of components) {
  if (!categoryLabels.has(c.category)) {
    problems.push(`组件 ${c.slug} 的 category「${c.category}」不在 meta/components.mjs 的 categories 里`);
  }
  if (!demoFiles.has(c.slug)) {
    problems.push(`缺少 demo：apps/playground/src/showcase/demos/${c.slug}.vue（${c.title}）`);
  }
}
for (const slug of demoFiles) {
  if (!slugs.has(slug)) {
    problems.push(`孤儿 demo：demos/${slug}.vue 没有对应的组件条目（slug 拼错或组件已删？）`);
  }
}
for (const h of hooks) {
  if (!KNOWN_HOOK_KINDS.has(h.kind)) {
    problems.push(`hook ${h.name} 的 kind「${h.kind}」未知（应为 shared / component / runtime）`);
  }
  if (!hookFiles.has(h.name)) {
    problems.push(`缺少 hook demo：apps/playground/src/showcase/hooks/${h.name}.vue`);
  }
}
for (const name of hookFiles) {
  if (!hookNames.has(name)) {
    problems.push(`孤儿 hook demo：hooks/${name}.vue 没有对应的 hooks 条目`);
  }
}

// 空壳 demo（占位文件）同样视为未完成：至少要有 script 或 template
for (const [dir, names] of [
  [DEMO_DIR, demoFiles],
  [HOOK_DIR, hookFiles],
]) {
  for (const name of names) {
    const file = path.join(dir, `${name}.vue`);
    if (fs.statSync(file).size < 80) {
      problems.push(`demo 过短疑似占位：${path.relative(ROOT, file)}（${fs.statSync(file).size} 字节）`);
    }
  }
}

/**
 * 模板里的 <VaXxx> 必须是公开导出：Vue 对未知标签静默降级为自定义元素，
 * 拼错一个组件名只会让页面少一块——这正是本次 review 抓到的典型问题。
 */
for (const [dir, names] of [
  [DEMO_DIR, demoFiles],
  [HOOK_DIR, hookFiles],
]) {
  for (const name of names) {
    const source = fs.readFileSync(path.join(dir, `${name}.vue`), "utf8");
    for (const m of source.matchAll(/<(Va[A-Z][A-Za-z0-9]*)/g)) {
      if (!exportedNames.has(m[1])) {
        problems.push(`${path.relative(ROOT, path.join(dir, `${name}.vue`))} 使用了未导出的组件 <${m[1]}>`);
      }
    }
  }
}

if (problems.length > 0) {
  console.error(`✗ 展示完整性校验失败（${problems.length} 项）：`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}

console.log(
  `✓ 展示完整性：${components.length} 组件 / ${categories.length} 分类 / ${hooks.length} hooks，demo 全覆盖`,
);
