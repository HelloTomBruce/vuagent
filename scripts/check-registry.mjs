#!/usr/bin/env node
/**
 * 校验已生成的 registry 工件自包含性（TASK-009）。
 * 防手改/防回归：
 *   ① 每条 item 的任何相对 import 必须可由「条目自身文件 + registryDependencies」解析；
 *   ② 组件模板里真实用到的共享样式类（va-act / 动效类 / 表面类），拷贝文件里必须有定义
 *      ——0.12.1 事故：`data-table` 是 `<style scoped>`，生成器旧实现只认裸 `<style>`，
 *      静默漏掉 `.va-act` 基类，拷出来的「加一行」按钮是无样式裸按钮。
 * 用法：node scripts/check-registry.mjs（CI 与 pnpm registry:check）
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkItemSelfContainment } from "./registry-rules.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const OUT_DIR = path.join(ROOT, "packages/ui/registry");

let bad = 0;
const entries = fs
  .readdirSync(OUT_DIR)
  .filter((f) => f.endsWith(".json") && f !== "index.json")
  .map((f) => JSON.parse(fs.readFileSync(path.join(OUT_DIR, f), "utf8")));
// 全局 target 并集：校验组件间引用的文件确实随依赖条目分发
const globalTargets = new Set(entries.flatMap((item) => item.files.map((f) => f.target)));

for (const item of entries) {
  const problems = checkItemSelfContainment(item, globalTargets);
  if (problems.length) {
    bad++;
    console.error(`✗ ${item.name}.json\n` + problems.map((p) => `    ${p}`).join("\n"));
  }
}
// ── ② 共享样式覆盖：模板里用了就必须有定义（含组件自身 CSS 是否内联）──
const SHARED_FAMILIES = [
  { name: "button(va-act)", use: /\bva-act\b/, defs: [".va-act{"] },
  {
    name: "motion(动效类)",
    use: /\b(va-enter-[\w-]+|va-exit-[\w-]+|va-crossfade|va-fade-in|va-copy[\w-]*|va-spotlight|va-shake)\b/,
    defs: [".va-spotlight{", ".va-copy{"],
  },
  { name: "surface(表面类)", use: /\b(va-glass|va-noise)\b/, defs: [".va-glass{", ".va-noise{"] },
];
/** 类名比对忽略空白：源码 `.va-act {` 与压缩后 `.va-act{` 视为同一规则 */
const squash = (t) => t.replace(/\s+/g, "");
const compRoot = path.join(ROOT, "packages/ui/src/components");
let cssGaps = 0;

for (const item of entries) {
  const dir = path.join(compRoot, item.name);
  if (!fs.existsSync(dir)) continue;
  const vueName = fs.readdirSync(dir).find((f) => f.endsWith(".vue"));
  if (!vueName) continue;
  const src = fs.readFileSync(path.join(dir, vueName), "utf8");
  // 只看模板且剔除 HTML 注释：注释里提到类名不代表真的用到（data-table 就有一行）
  const template = src.split(/<style/)[0].replace(/<!--[\s\S]*?-->/g, "");
  const reg = squash(item.files.map((f) => f.content || "").join("\n"));
  const gaps = SHARED_FAMILIES.filter((fam) => fam.use.test(template)).filter(
    (fam) => !fam.defs.some((d) => reg.includes(squash(d))),
  );
  if (gaps.length) {
    cssGaps++;
    bad++;
    console.error(`✗ ${item.name}.json\n` + gaps.map((g) => `    模板使用 ${g.name}，但拷贝里没有对应定义（共享样式未内联）`).join("\n"));
  }
}

if (bad > 0) {
  console.error(`\n${bad} 个条目不自包含 —— 相对引用需内联共享 composables/utils（组件间依赖声明 registryDependencies），
共享样式族需由 scripts/build-registry.mjs 追加独立 <style> 块`);
  process.exit(1);
}
console.log(`✓ registry 自包含检查通过（${entries.length} 个条目；CSS 覆盖含 ${SHARED_FAMILIES.length} 个共享样式族）`);
