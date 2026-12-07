#!/usr/bin/env node
/**
 * 生成 llms.txt 与 llms-full.txt（供 AI 编码工具一次性读取组件库能力）。
 * 数据源：meta/components.mjs。用法：pnpm llms
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { components } from "../meta/components.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

/** 分类取 meta 声明顺序（保持与组件总览一致，新增分类自动纳入） */
const CATEGORIES = [...new Set(components.map((c) => c.category))];

const header = `# Vuagent

> Vue 生态第一个 Agent Ops 组件库：为 AI agent 产品的运行时操作界面（计划 / 审批 / 工具调用 / 上下文 / 收件箱）而生的 Vue 3 组件。
> 每个组件 = 薄模板 + 独立样式 + 强类型 + composable 逻辑；peer 仅需 vue ^3.5（运行时依赖 @lucide/vue 与 markdown-it），亮暗双主题（跟随 [data-theme="dark"] / .dark），全部动效尊重 prefers-reduced-motion。

## 安装与使用

- npm：\`npm i @vuagent/ui\`，从 \`@vuagent/ui\` 导入组件，并引入 \`@vuagent/ui/tokens.css\`、\`@vuagent/ui/base.css\`（可选画布基准）与 \`@vuagent/ui/styles.css\`（组件样式）
- shadcn-vue registry：注册 \`"@vuagent": "https://hellotombruce.github.io/vuagent/r/{name}.json"\` 后先 \`npx shadcn-vue add @vuagent/tokens\`，再 \`npx shadcn-vue add @vuagent/<name>\`（文件落到 components/ui/<name>/，条目自包含）
- 基础约定：Props 枚举对齐 affectUI（size: sm/md/lg，status: running/success/error）；时间统一毫秒；事件名 camelCase
- 主题：覆盖 \`:root\` 上的 \`--va-*\` 设计令牌即可全库换肤；组件级覆盖用局部变量（如 --va-btn-ink）
- llms-full.txt：全部组件的 props 明细表
`;

/**
 * 分类 → docs 聚合页（评审 O11）。
 * docs 站只有聚合页（/components/{agent-ops,chat,overlays,forms,charts,screens,effects} 与
 * /components/ 总览）——组件 slug 没有独立页面，按 slug 拼 URL 会产出上百条 404
 * 链接，而 llms.txt 是给 LLM 直接消费的入口，错链等于教错 API 位置。
 */
const DOC_PAGE_BY_CATEGORY = {
  "Agent-Ops": "agent-ops",
  Chat: "chat",
  基础: "overlays",
  表单: "forms",
  反馈: "charts",
  图表: "charts",
  Screens: "screens",
  Blocks: "screens",
  Illustrations: "effects",
  动效: "effects",
  // 注意：meta 的分类值是 label（含中文），与 categories[].id 混用——见文件头注记
};

/**
 * 组件 → 文档 URL。
 * 未收录分类回落到站点组件总览（不再按 slug 拼 URL：slug 没有独立页面）。
 */
function docUrlOf(c) {
  const page = DOC_PAGE_BY_CATEGORY[c.category] ?? "";
  return `https://hellotombruce.github.io/vuagent/components/${page}`;
}

let full = header;
let short = header;

for (const cat of CATEGORIES) {
  const list = components.filter((c) => c.category === cat);
  if (!list.length) continue;
  short += `\n## ${cat}\n\n`;
  full += `\n## ${cat}\n\n`;
  for (const c of list) {
    short += `- [${c.title}](${docUrlOf(c)}): ${c.desc}（${c.components.join(" / ")}）\n`;
    full += `### ${c.title}\n\n${c.desc}\n\n组件：${c.components.join("、")}\n\n| Prop / 事件 | 类型 | 默认 | 说明 |\n|---|---|---|---|\n`;
    for (const p of c.props) {
      full += `| \`${p.name}\` | \`${p.type}\` | ${p.default} | ${p.desc} |\n`;
    }
    full += "\n";
  }
}

fs.writeFileSync(path.join(ROOT, "llms.txt"), short);
fs.writeFileSync(path.join(ROOT, "llms-full.txt"), full);
console.log(`✓ llms.txt（${short.length} 字符）`);
console.log(`✓ llms-full.txt（${full.length} 字符）`);
