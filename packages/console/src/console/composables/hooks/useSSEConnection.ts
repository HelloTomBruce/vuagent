/**
 * SSE 连接消费器已上移 @vuagent/stream-domain（P1-S6 / 设计 §1.1）：
 * console 反向消费桥（re-export 单轨，与 ui runtime/sse 同一实现）。
 */
export { consumeSSEStream } from "@vuagent/stream-domain";
export type { SSEConsumeOptions, SSEConsumeResult } from "@vuagent/stream-domain";
