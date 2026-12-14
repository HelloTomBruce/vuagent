/**
 * 共享 SSE 消费件（TASK-114 双轨归一）——实现已迁入
 * @vuagent/stream-domain（console 能力下沉 P1-S3 / console-capability-packages-p1-design.md §4.3）：
 * 本文件保持 ui 已发布导出面逐字节不变（反向 re-export 单轨；零依赖纯函数
 * 子模块允许 ui 反向消费，红线精确化见设计 §0.2）。
 */
export { consumeSSEStream, parseSSEChunk } from "@vuagent/stream-domain/stream/sse";
export type { SSEConsumeOptions, SSEConsumeResult, SSEParseResult } from "@vuagent/stream-domain/stream/sse";
