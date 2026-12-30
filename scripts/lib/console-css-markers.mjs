/**
 * console 产物 CSS 的必备标记 —— 「共享样式自足性」的单一事实源。
 *
 * 为什么需要它：`@vuagent/ui` 的 `src/index.ts` 里用裸 import 引入了**全库共享**样式
 * （`styles/motion.css` / `styles/surface.css`）。这类「只为副作用而存在」的导入
 * 在 dev（Vite 不 tree-shake）下一定生效，但在**消费方构建产物**里只有在包声明
 * `sideEffects` 覆盖到入口文件时才不会被消除——0.12.0 就是这样丢掉了按钮全部变体
 * （当时的 `.va-act--*` 基类，TASK-191 已删除并由 VaButton 组件自带 CSS）：包能装、
 * 服务能起、页面能开，只有按钮退化成浏览器默认样式。
 *
 * 因此判定口径必须是「产物里有没有这些类的真实规则」，而不是「有没有 CSS 文件」。
 * 使用方：`scripts/check-console-css.mjs`（CI 构建后）与 `scripts/lib/smoke-runtime.mjs`
 * （发布后产物冒烟）——两处共用一张表，避免一边通过另一边漏。
 */
export const CONSOLE_CSS_MARKERS = [
  { probe: "--va-bg:", label: "设计令牌 --va-bg（styles/tokens.css）" },
  { probe: ".va-console", label: "console shell 样式" },
  { probe: ".va-btn--accent", label: "VaButton 变体（components/button/VaButton.css）" },
  // ↓ 两份全库共享样式的探针：任何一个缺失都说明 sideEffects/入口链把裸 import 掉了
  { probe: ".va-spotlight", label: "共享动效类（styles/motion.css）" },
  { probe: ".va-glass", label: "共享表面类（styles/surface.css）" },
];

/** 返回缺失的标记说明数组（空数组 = 全部命中） */
export function findMissingMarkers(cssText) {
  const missing = [];
  for (const { probe, label } of CONSOLE_CSS_MARKERS) {
    if (!cssText.includes(probe)) missing.push(label);
  }
  return missing;
}
