/**
 * @vuagent/workbench-ui —— console 级组合组件公开导出面（private 包；导出面变更即评审对象）。
 *
 * 依赖方向（.dependency-cruiser.cjs）：ui + stream-domain 单向；组件 props 驱动消费
 * TurnView，不持有 domain 引用；组件不发 fetch（信封提交经 onSubmitAction prop 注入）。
 * 详见 docs/design/console-capability-packages-p1-design.md §6。
 */

// P2：组合组件（CardRenderer / UsagePanel / DockedPlanBar）
export { default as CardRenderer } from "./CardRenderer.vue";
export type { WbActionSubmitResult } from "./CardRenderer.vue";
export { default as UsagePanel } from "./UsagePanel.vue";
export type { WbUsageState, WbUsageWindowPreset, WbSessionCost } from "./UsagePanel.vue";
export { default as DockedPlanBar } from "./DockedPlanBar.vue";

// P2：过程折叠策略（自 console useProcessCollapse 平移；settings 注入化）
export {
  useProcessCollapse,
  isProcessCollapsed,
  abortReasonLabelOf,
  DEFAULT_WB_INTERACTION_SETTINGS,
} from "./useProcessCollapse.js";
export type { ProcessCollapseOptions } from "./useProcessCollapse.js";

// P2：内置最小 copy 目录（wb.* 键空间）
export { useWbCopy, wbDefaultCopy } from "./locale/index.js";
export { wbZhCN } from "./locale/zh-CN.js";
export { wbEnUS } from "./locale/en-US.js";

// view-only 探针卡（本地优先交互样板，验证纯展示组件的注册使用）
export {
  PreviewSliderCard,
  PreviewSegmentCard,
  PreviewToggleCard,
  PreviewSortCard,
  previewProbeCards,
} from "./PreviewProbes.js";
