/**
 * 共享 SSE 消费件（TASK-114 双轨归一）——实现在 @vuagent/stream-domain
 * （console 能力下沉 P1-S3 / console-capability-packages-p1-design.md §4.3）：
 * ui 保持已发布导出面不变（单轨，双方消费同一份实现）。
 *
 * **薄委托而非 re-export**（发布缺陷 0.18.0 修复）：`export { x } from "私有包"`
 * 会被 vite-plugin-dts 原样写进 dist/types/*.d.ts——外部消费者 typecheck 撞
 * TS2307（private 包不发布，装不到）。改为本地函数转调后，d.ts 只含本地签名
 * （类型自 @vuagent/protocol），打包产物自包含；JS 侧仍由 rollup 内联同一实现，
 * 运行时零额外依赖。
 */
import {
  consumeSSEStream as consumeSSEStreamImpl,
  parseSSEChunk as parseSSEChunkImpl,
} from "@vuagent/stream-domain/stream/sse";
import type {
  SSEParseResult,
  SSEConsumeOptions,
  SSEConsumeResult,
} from "@vuagent/protocol";

export type { SSEConsumeOptions, SSEConsumeResult, SSEParseResult };

/**
 * SSE 文本流块解析（纯函数）：增量 chunk + 上次残余 buffer → 本次完整 data 载荷
 * 与新的残余 buffer。语义见实现侧文档（跨 chunk 半包 / CRLF / 多行 data 合并）。
 */
export function parseSSEChunk(chunk: string, buffer: string): SSEParseResult {
  return parseSSEChunkImpl(chunk, buffer);
}

/**
 * 消费 SSE 流至收尾/断开（泛型事件、AbortError 分类、解析失败钩子）；
 * 参数与返回语义见实现侧文档。
 */
export async function consumeSSEStream<T = unknown>(
  options: SSEConsumeOptions<T>
): Promise<SSEConsumeResult> {
  return consumeSSEStreamImpl<T>(options);
}
