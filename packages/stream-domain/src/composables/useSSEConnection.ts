/**
 * SSE 连接消费器（TASK-114 双轨归一；P1-S6 上移）：实现收口至本包 stream/sse
 * （与 ui runtime/sse 反向 re-export 同一实现），本文件仅保留宿主侧导入面。
 * 语义：fetch Response → 事件流（reader / 半包 / [DONE] / AbortError 分类）。
 */
export { consumeSSEStream } from "../stream/sse.js";
export type { SSEConsumeOptions, SSEConsumeResult } from "../stream/sse.js";
