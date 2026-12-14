/**
 * 流消费件类型契约（console 能力下沉 P1 评审 C1 修复）：
 * SSE 解析与 delta 合帧缓冲的类型定义——事实源在 @vuagent/protocol，
 * stream-domain（实现）与 @vuagent/ui（re-export 垫片）双侧 re-export。
 *
 * 归属 protocol 的理由：这两个纯函数件的**类型**是流消费的公共契约——
 * 定义在 stream-domain（private）会让已发布的 ui 类型面（d.ts）悬空引用
 * private 包（发布阻断）；定义在 ui 则与实现的归属地分裂出类型双份漂移。
 * protocol 零依赖、双侧合法引用，永久消除两难。
 */

/** SSE 文本流块解析结果 */
export interface SSEParseResult {
  /** 本次完整取出的 data 载荷（JSON 字符串或 "[DONE]"） */
  payloads: string[];
  /** 未凑齐事件的残余 buffer，需带回下一次调用 */
  buffer: string;
}

export interface SSEConsumeOptions<T = unknown> {
  /**
   * 打开流：唯一的传输扩展点（调用方完全掌控 fetch/headers/URL/重连策略——
   * POST 发起、GET 重连、代理转发、自定义鉴权都在这里做）。
   * 非 2xx 应在本函数内抛错（错误原样透传给调用方）。
   */
  open: () => Promise<Response>;
  /**
   * 已解析的事件对象（[DONE] 不经过此回调，走 onDone）。
   * 泛型 T 指定事件类型，免去调用方断言。
   */
  onEvent: (event: T) => void;
  /** 服务端收尾标记（data: [DONE]）；流自然读完但未发 [DONE] 时不会触发 */
  onDone?: () => void;
  /** 本地中止信号（兜底断开手段；中止 → 结果 aborted:true 而非抛错） */
  signal?: AbortSignal;
  /**
   * 解析失败钩子（扩展点）：data 块 JSON 解析失败时调用（缺省 console.warn 后
   * 跳过该块——单块损坏不拖垮整条流）。宿主可接告警/采样/降级渲染。
   */
  onParseError?: (payload: string, err: unknown) => void;
}

export interface SSEConsumeResult {
  /** true = 因本地 abort 断开（非服务端正常收尾） */
  aborted: boolean;
}

/** 帧调度器抽象（扩展点）：缺省 rAF；测试手动跑帧 / worker / 自定义节流可注入 */
export interface DeltaBufferScheduler {
  /** 调度一帧，返回句柄（供 cancel 使用） */
  schedule(callback: () => void): unknown;
  /** 取消一帧（handle 为 schedule 的返回值） */
  cancel(handle: unknown): void;
}

export interface DeltaBufferOptions {
  /** 提交回调：缓冲 flush 时以累积文本调用（幂等：空缓冲不调用） */
  commit: (accumulated: string) => void;
  /** 帧调度器；缺省 rAF（无 rAF 环境同步降级） */
  scheduler?: DeltaBufferScheduler;
}

export interface DeltaBuffer {
  /** 累积一条 delta 并调度帧提交 */
  push(delta: string): void;
  /** 即时提交缓冲（幂等：空缓冲时 commit 不被调用） */
  flush(): void;
  /** 丢弃缓冲（不 commit） */
  drop(): void;
  /** 是否有未提交的累积文本（测试/防御断言用） */
  readonly pendingText: string;
}
