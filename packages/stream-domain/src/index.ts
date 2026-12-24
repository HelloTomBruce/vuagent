/**
 * @vuagent/stream-domain —— 数据域层公开导出面（private 包；导出面变更即评审对象）。
 *
 * 三条依赖红线（.dependency-cruiser.cjs）：禁 @vuagent/ui 运行时依赖
 * （type-only 豁免）/ workbench-ui 方向单向 / ui 禁本包 composables 反向消费。
 * 详见 docs/design/console-capability-packages-p1-design.md §3/§8。
 */

// S2：契约类型（TurnView/ActionCard/会话与模型条目）
export * from "./types.js";
// S4：流归约（reducer/blocks）
export * from "./stream/reducer.js";
export * from "./stream/blocks.js";
// S5：Harness API 客户端（copy/acceptLanguage 模块级注入点）
export * from "./api/client.js";
export * from "./api/envoy.js";
// S3：SSE 解析（自 ui runtime/sse 迁入实现，ui 反向 re-export 单轨）
export { consumeSSEStream, parseSSEChunk } from "./stream/sse.js";
export type { SSEConsumeOptions, SSEConsumeResult, SSEParseResult } from "./stream/sse.js";
// S6：零 Vue 依赖帧合帧缓冲（自 ui runtime/useDeltaBuffer 迁入实现，ui 反向 re-export 单轨）
export { createDeltaBuffer } from "./stream/delta-buffer.js";
export type { DeltaBuffer, DeltaBufferOptions, DeltaBufferScheduler } from "./stream/delta-buffer.js";
// S6/S7：composables / adapter / auto-collapse 上移
export * from "./composables/useSessionRunRegistry.js";
export * from "./composables/useContextGauge.js";
export * from "./composables/useAgentPlanState.js";
export * from "./composables/useTurnAbort.js";
export * from "./composables/useSSEConnection.js";
export * from "./composables/useChatStream.js";
export * from "./composables/useSessions.js";
export * from "./composables/useWorkspaces.js";
export * from "./adapter/turn-to-blocks.js";
export * from "./auto-collapse.js";
