/**
 * 流式文本 rAF 合帧缓冲（TASK-104/TASK-114 共享件）——实现在
 * @vuagent/stream-domain（P1-S6 单轨反转；零 Vue 依赖纯函数）。
 *
 * **薄委托而非 re-export**（发布缺陷 0.18.0 修复）：`export { x } from "私有包"`
 * 会原样落进 dist/types/*.d.ts，外部消费者 typecheck 撞 TS2307。改为本地函数
 * 转调后 d.ts 自包含（类型自 @vuagent/protocol），JS 侧仍由 rollup 内联。
 */
import { createDeltaBuffer as createDeltaBufferImpl } from "@vuagent/stream-domain/stream/delta-buffer";
import type { DeltaBuffer, DeltaBufferOptions } from "@vuagent/protocol";

export type { DeltaBuffer, DeltaBufferOptions, DeltaBufferScheduler } from "@vuagent/protocol";

/**
 * 创建 rAF 合帧缓冲：push 累积、帧边界提交、flush 立即提交、drop 丢弃。
 * 语义（陈旧帧防御 / 无 rAF 同步降级）见实现侧文档。
 */
export function createDeltaBuffer(options: DeltaBufferOptions): DeltaBuffer {
  return createDeltaBufferImpl(options);
}
