/**
 * 流式文本 rAF 合帧缓冲（TASK-104/TASK-114 共享件）——实现已迁入
 * @vuagent/stream-domain（console 能力下沉 P1-S6 / console-capability-packages-p1-design.md：
 * createDeltaBuffer/DeltaBuffer 为零 Vue 依赖纯函数，与 sse 同模式单轨反转）。
 * 本文件保持 ui 已发布导出面逐字节不变（反向 re-export；零依赖纯函数
 * 子模块允许 ui 反向消费，红线精确化见设计 §0.2）。
 */
export {
  createDeltaBuffer,
  type DeltaBuffer,
  type DeltaBufferOptions,
  type DeltaBufferScheduler,
} from "@vuagent/stream-domain/stream/delta-buffer";
