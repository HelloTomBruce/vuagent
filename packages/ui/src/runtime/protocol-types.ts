/**
 * 内联自 @vuagent/protocol 的类型定义（vendored）。
 *
 * 为什么内联：@vuagent/ui 以 npm 包分发（dist 产物），运行时 JS 已将这些
 * 契约仅作类型使用（bundle 自包含，仅外部依赖 vue）；若保留对
 * @sinclair/typebox 的依赖声明，发布后宿主会解析到一个 npm 上不存在的
 * workspace 包，导致 `npm i @vuagent/ui` 直接失败。内联类型让发布包
 * 零外部依赖（peer 仅 vue），契约语义与 @vuagent/protocol 保持一致，
 * 两端类型演进时需人工同步（见 packages/protocol/src/lifecycle.ts /
 * stream-schema.ts / interaction.ts），同步由 scripts/check-protocol-sync.mjs 卡口机械把关。
 *
 * v0.14：UIStreamEvent 词表退役（TASK-056 退役计划条件 1 兑现），runtime
 * useAgentChat 迁移至 HarnessStreamEvent（server SSE 直发词表，全链路单一
 * 事实来源 stream-schema.ts）。HarnessStreamEvent / UsageContextPart /
 * HarnessStreamEventType 在 protocol 侧是 Static<>/keyof 计算类型，此处按
 * Schema 语义展开为字面声明（卡口对计算类型做名集合比对，形状保真由
 * protocol 侧 Schema 测试与本包事件快照测试双侧兜底）。
 * TASK-090：vendor 交互契约类型（protocol/src/interaction.ts）——
 * 信封（UIActionEnvelope）与交互能力声明（UIComponentInteraction）。
 */

/**
 * Agent 组件的四态生命周期：
 * 1. streaming: 大模型正在流式输出参数（可能是不完整 Partial 对象）
 * 2. executing: 参数已完整，正在后台执行或等待人工审批交互（挂起中）
 * 3. done: 执行完毕或审批已完成，呈现最终回执状态
 * 4. error: 执行失败或被超时拒绝
 */
export type AgentComponentStatus = "streaming" | "executing" | "done" | "error";

/**
 * 所有 Agent UI 组件的标准输入 Props 接口
 */
export interface AgentComponentBaseProps<TArgs = Record<string, any>, TResult = any> {
  toolCallId: string;
  componentName: string;
  status: AgentComponentStatus;
  args: Partial<TArgs>;
  result?: TResult;
  error?: string;
  /**
   * 交互类组件向服务端（或 ActionHub）提交决策或表单数据的回调
   */
  onSubmitAction?: (payload: any) => Promise<void> | void;
  /**
   * 是否只读模式（历史记录查看或禁用交互）
   */
  readonly?: boolean;
}

/**
 * 混排消息块结构（用于构建前端流式对话树）
 */
export type MessageBlock =
  | {
      id: string;
      kind: "text";
      content: string;
    }
  | {
      id: string;
      kind: "thought";
      content: string;
    }
  | {
      id: string;
      kind: "component";
      toolCallId: string;
      componentName: string;
      status: AgentComponentStatus;
      args: Record<string, any>;
      result?: any;
      error?: string;
    };

// ==========================================
// HarnessStreamEvent（vendored 自 protocol/src/stream-schema.ts，v0.14）
// server (SSE 推送) 与前端 (流式消费) 共用的 18 事件契约。
// ==========================================

/** usage 事件的上下文分段（窗口占用口径的分段格子） */
export type UsageContextPart = {
  id: string;
  label: string;
  tokens: number;
  kind: "system" | "history" | "tools";
};

/** traj 信封内联的轨迹事件形状（匿名内联于 HarnessStreamEvent 的 traj 成员） */

/**
 * Harness 标准事件流（18 事件判别联合）。
 * 字面展开对应 stream-schema.ts 的 TypeBox 定义——schema 是唯一事实来源，
 * 本副本仅类型使用；漂移由 check-protocol-sync 卡口（名集合层）+ 事件快照测试兜底。
 */
export type HarnessStreamEvent =
  | { type: "thought_delta"; seq?: number; messageId?: string; delta: string }
  | { type: "text_delta"; seq?: number; messageId: string; delta: string }
  | {
      type: "ui_agent_plan";
      seq?: number;
      title: string;
      steps: Array<{
        id: string;
        title: string;
        status: "pending" | "running" | "done" | "error";
        duration?: number;
        startedAt?: number;
      }>;
    }
  | {
      type: "ui_code_diff";
      seq?: number;
      file: string;
      oldCode: string;
      newCode: string;
      additions?: number;
      deletions?: number;
    }
  | {
      type: "ui_terminal_log";
      seq?: number;
      title?: string;
      lines: Array<{
        text: string;
        kind?: "cmd" | "stdout" | "stderr" | "ok" | "warn";
      }>;
    }
  | {
      type: "ui_metric_chart";
      seq?: number;
      title?: string;
      points: Array<{ time: string; value: number }>;
    }
  | {
      type: "tool_call_start";
      seq?: number;
      messageId: string;
      toolCallId: string;
      toolName: string;
    }
  | {
      type: "tool_call_args_delta";
      seq?: number;
      toolCallId: string;
      partialArgs: Record<string, unknown>;
    }
  | {
      type: "tool_call_executing";
      seq?: number;
      toolCallId: string;
      toolName: string;
      args: Record<string, unknown>;
    }
  | {
      type: "tool_call_result";
      seq?: number;
      toolCallId: string;
      toolName: string;
      status: "done" | "error";
      data?: unknown;
      error?: string;
      /** M5 审计面：执行环境级别（旧服务端缺省 = direct） */
      enforcement?: "direct" | "seatbelt" | "windows-account";
      /** M5 审计面：硬底线命中标记 */
      floor?: "hard-floor";
    }
  | {
      type: "usage";
      seq?: number;
      promptTokens: number;
      completionTokens: number;
      totalTokens: number;
      contextWindow?: number;
      parts?: UsageContextPart[];
      reasoningTokens?: number;
      cachedTokens?: number;
      cacheCreationTokens?: number;
    }
  | {
      type: "suspended";
      seq?: number;
      actionId: string;
      toolName: string;
      args: Record<string, unknown>;
      timeoutMs: number;
      /** 被挂起工具声明的风险级别（透传 HarnessTool.riskLevel；缺省 = 老 server，前端保守回退 high） */
      riskLevel?: "low" | "medium" | "high";
      /** M5 审计面：执行环境级别（旧服务端缺省 = direct） */
      enforcement?: "direct" | "seatbelt" | "windows-account";
      /** M5 审计面：硬底线命中标记（存在即隐藏「本会话总是允许」入口） */
      floor?: "hard-floor";
    }
  | {
      type: "traj";
      seq?: number;
      event: {
        id: string;
        at: number;
        endAt?: number;
        lane: "input" | "model" | "tool";
        role: "user" | "assistant" | "tool" | "system" | "context";
        title: string;
        detail?: string;
        result?: string;
        turn: number;
        durationMs?: number;
      };
    }
  | { type: "resumed"; seq?: number; actionId: string; payload: unknown }
  | { type: "turn_end"; seq?: number; stepCount: number; durationMs: number }
  | {
      type: "turn_start";
      seq?: number;
      turnId: string;
      startedAt: number;
      /** v0.14 转正（TASK-101）：mid-turn resume 归因——本轮自 checkpoint 续跑 */
      resumed?: boolean;
      resumedCheckpointId?: string;
    }
  | {
      type: "aborted";
      seq?: number;
      turnId?: string;
      reason: "user" | "timeout" | "preempt" | "process_restart" | "token_budget";
    }
  | { type: "error"; seq?: number; message: string; code?: string };

/** 全部事件名联合（keyof HarnessStreamEventSchemas 的字面展开） */
export type HarnessStreamEventType =
  | "thought_delta"
  | "text_delta"
  | "ui_agent_plan"
  | "ui_code_diff"
  | "ui_terminal_log"
  | "ui_metric_chart"
  | "tool_call_start"
  | "tool_call_args_delta"
  | "tool_call_executing"
  | "tool_call_result"
  | "usage"
  | "suspended"
  | "traj"
  | "resumed"
  | "turn_end"
  | "turn_start"
  | "aborted"
  | "error";

// ==========================================
// UI ↔ LLM 交互契约（vendored 自 protocol/src/interaction.ts，TASK-090）
// 信封在组件侧以类型化对象字面量构造；解析（parseUIActionPayload）只在 server 侧。
// ==========================================

/**
 * 协议侧为 @sinclair/typebox 的 TSchema（运行时校验只在 server 做）。
 * ui 侧不引入 typebox 运行时，仅以 JSON Schema 结构视角只读消费
 * （本地预校验见 runtime/interaction-validation.ts）——刻意保持宽松结构：
 * 回传值校验的权威永远在 server 边界（设计文档 §8「UI 回传不可信」）。
 * 非导出：仅为下方 vendored 声明提供同名标识符，不进发布类型面。
 */
type TSchema = Record<string, unknown>;

/** 交互元信息（对应 protocol ActionMetaSchema 的 Static 展开） */
export interface ActionMeta {
  /** 用户实际修改过的字段 key（区别于组件预填默认值） */
  editedFields?: string[];
  /** 用户交互耗时（毫秒） */
  durationMs?: number;
  /** 前端是否已过本地校验（服务端仍必须复核） */
  clientValidated?: boolean;
}

/** submit 信封：用户提交结构化值（values 形状由组件 resultSchema 约束） */
export interface UIActionSubmitEnvelope {
  kind: "submit";
  values: Record<string, unknown>;
  meta?: ActionMeta;
}

/**
 * cancel 信封：用户主动取消——一等公民而非错误
 * （设计文档 §3：混为 error 会诱导模型重试轰炸）
 */
export interface UIActionCancelEnvelope {
  kind: "cancel";
  reason?: string;
  meta?: ActionMeta;
}

/** patch 信封：L3 预留的增量编辑，不终结挂起（运行时本阶段不实现） */
export interface UIActionPatchEnvelope {
  kind: "patch";
  values: Record<string, unknown>;
  meta?: ActionMeta;
}

/** 回传信封判别联合（对应 protocol UIActionEnvelopeSchema 的 Static 展开） */
export type UIActionEnvelope =
  | UIActionSubmitEnvelope
  | UIActionCancelEnvelope
  | UIActionPatchEnvelope;

export type UIActionKind = UIActionEnvelope["kind"];

/**
 * 交互能力分级（设计文档 §2）：
 * - L0 presentational：纯展示，无回传通道（缺省等级）；
 * - L1 decision：有限决策集（approve/deny），枚举型 payload；
 * - L2 form：结构化值采集——必须声明 resultSchema；
 * - L3 collaborative：多次增量 patch，终态由显式 submit/cancel 触发——必须声明 resultSchema。
 */
export type UIInteractionLevel = "L0" | "L1" | "L2" | "L3";

/**
 * 本地交互模式（local-first interactions，docs/design/local-first-interactions.md §3）：
 * 与 level 正交的「交互裁决地点」声明——声明交互是否需要离开客户端。
 * - view-only：交互只改客户端视图态（滑块预览 / tab 切换 / 折叠 / 排序），
 *   永不出口——零信封、零网络、零 token。仅合法于 L0。
 * - edits-until-submit：编辑增量先本地累积，submit 终态一次全量回传
 *   （patch 通道对该组件关闭，server 侧 422 PATCH_LOCAL_MODE）。仅合法于 L3。
 *
 * 缺省 undefined = 行为完全同现状（L3 走 patch 暂存，其余无本地语义）。
 * 该声明不进模型上下文、不进工具 schema——契约词汇 + 定义期校验之用，
 * 「本地 vs 回传」决策表见 local-first-interactions.md §3.2。
 */
export type UILocalInteractionMode = "view-only" | "edits-until-submit";

/**
 * 组件交互声明（挂在 RegisteredComponentEntry.interaction）。
 *
 * 刻意用 TS interface 而非 TypeBox Schema：resultSchema 本身是 TSchema
 * （schema 的 schema 在 TypeBox 里只能退化为 Unknown，失去校验意义），
 * 且该声明是定义期契约，不是线格式。
 */
export interface UIComponentInteraction {
  level: UIInteractionLevel;
  /**
   * 本地交互模式（与 level 正交，缺省 undefined = 现状行为）：
   * - "view-only"：交互只改客户端视图态、永不出口（仅合法于 L0）；
   * - "edits-until-submit"：L3 编辑增量先本地累积、submit 终态一次全量回传，
   *   patch 通道关闭（仅合法于 L3）。
   * 合法组合由 server 侧 assertValidInteraction() 定义期把关。
   */
  local?: UILocalInteractionMode;
  /**
   * UI → LLM 方向的回传值 Schema（L2/L3 必填，或与 deriveResultSchema 二选一）：
   * 一身三任——服务端边界校验规则 / 模型词汇表（字段 description）/ 摘要生成模板。
   */
  resultSchema?: TSchema;
  /**
   * args 驱动的 resultSchema 派生器（TASK-092，与 resultSchema 二选一）：
   * resultSchema 不允许模型自行声明（设计文档 §7——模型给的 fields 是输入，
   * resultSchema 是推导结果，防止模型通过自定义 resultSchema 放宽校验），
   * ui_form 这类「Schema 由模型入参决定」的组件通过本回调在服务端/前端
   * 按同一份 fields 推导（派生逻辑本体见 form.ts deriveFormResultSchema）。
   * 定义期合法性由 assertValidInteraction() 把关（L2/L3 两者至少其一）。
   */
  deriveResultSchema?: (args: Record<string, unknown>) => TSchema;
  /**
   * 挂起超时的语义归属：deny（L1 缺省，视为拒绝）/ cancel（L2 缺省，视为放弃）。
   * 超时不允许映射为 submit（半成品值不得当作用户意图，设计文档 §6）。
   */
  timeoutMeaning?: "cancel" | "deny";
}
/** 事件契约校验失败详情（protocol 侧字面接口，卡口文本级比对；置于文件尾对齐其 EOF 终止边界） */
export interface StreamEventValidationError {
  path: string;
  message: string;
}
