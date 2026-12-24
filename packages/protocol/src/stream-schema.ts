/**
 * @vuagent/protocol
 * HarnessStreamEvent 的 TypeBox Schema —— 事件契约的唯一事实来源（TASK-053）
 *
 * stream.ts 的 HarnessStreamEvent 类型由本文件 Static<> 推导（消除手写 interface
 * 与 schema 的双事实来源漂移）。SSE 是序列化边界：服务端漏字段/类型漂移在此
 * 被运行时校验拦截，而非前端 reducer 静默错乱。
 *
 * 校验策略：默认非严格（不设 additionalProperties:false）——服务端新增字段对
 * 旧校验器前向兼容；字段漏发/类型错发立即拒绝。
 *
 * 生产运行时路径（StreamOrchestrator.formatSSE）不挂校验（零开销）；校验供
 * 测试契约回归与下游消费方自行把关。
 */

import { Type, type Static } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";
import { TrajLaneSchema, TrajRoleSchema, PlanStepStatusSchema } from "./tools.js";

// ==========================================
// 共享子结构
// ==========================================

/** N1（TASK-060）：18 个事件的 hub 广播序号字段统一常量——字段形状与描述的单一事实来源 */
const SeqField = Type.Optional(
  Type.Number({ description: "hub 广播序号（1 起），增量重连去重用（TASK-054）" })
);

export const UsageContextPartSchema = Type.Object({
  id: Type.String(),
  /** 悬停 tooltip 的分段名称，如 "系统提示" */
  label: Type.String(),
  tokens: Type.Number(),
  kind: Type.Union([
    Type.Literal("system"),
    Type.Literal("history"),
    Type.Literal("tools"),
  ]),
});

export type UsageContextPart = Static<typeof UsageContextPartSchema>;

/** traj 事件内联轨迹形状（与 tools.ts TrajEventSchema 的差异：多 durationMs 可选字段） */
const TrajStreamEventSchema = Type.Object({
  id: Type.String(),
  at: Type.Number(),
  endAt: Type.Optional(Type.Number()),
  lane: TrajLaneSchema,
  role: TrajRoleSchema,
  title: Type.String(),
  detail: Type.Optional(Type.String()),
  result: Type.Optional(Type.String()),
  turn: Type.Number(),
  durationMs: Type.Optional(Type.Number()),
  /** 瞬态状态提示：模型重试 / 降级切换（前端流式指示器据此展示） */
  noticeKind: Type.Optional(Type.Union([Type.Literal("retry"), Type.Literal("fallback")])),
});

// ==========================================
// 逐事件 Schema（type literal 判别）
// ==========================================

export const ThoughtDeltaEventSchema = Type.Object({
  type: Type.Literal("thought_delta"),
  seq: SeqField,
  messageId: Type.Optional(Type.String()),
  delta: Type.String(),
});

export const TextDeltaEventSchema = Type.Object({
  type: Type.Literal("text_delta"),
  seq: SeqField,
  messageId: Type.String(),
  delta: Type.String(),
});

export const UiAgentPlanEventSchema = Type.Object({
  type: Type.Literal("ui_agent_plan"),
  seq: SeqField,
  title: Type.String(),
  steps: Type.Array(
    Type.Object({
      id: Type.String(),
      title: Type.String(),
      status: PlanStepStatusSchema,
      duration: Type.Optional(Type.Number()),
      startedAt: Type.Optional(Type.Number()),
    })
  ),
});

export const UiCodeDiffEventSchema = Type.Object({
  type: Type.Literal("ui_code_diff"),
  seq: SeqField,
  file: Type.String(),
  oldCode: Type.String(),
  newCode: Type.String(),
  additions: Type.Optional(Type.Number()),
  deletions: Type.Optional(Type.Number()),
});

export const UiTerminalLogEventSchema = Type.Object({
  type: Type.Literal("ui_terminal_log"),
  seq: SeqField,
  title: Type.Optional(Type.String()),
  lines: Type.Array(
    Type.Object({
      text: Type.String(),
      kind: Type.Optional(
        Type.Union([
          Type.Literal("cmd"),
          Type.Literal("stdout"),
          Type.Literal("stderr"),
          Type.Literal("ok"),
          Type.Literal("warn"),
        ])
      ),
    })
  ),
});

export const UiMetricChartEventSchema = Type.Object({
  type: Type.Literal("ui_metric_chart"),
  seq: SeqField,
  title: Type.Optional(Type.String()),
  points: Type.Array(
    Type.Object({
      time: Type.String(),
      value: Type.Number(),
    })
  ),
});

/**
 * 执行环境级别（M5 审计面 / sandbox-hardfloor-plan §8）：该调用实际所处的
 * 隔离强度——direct=无 OS 沙箱（现状默认）；seatbelt=macOS 沙箱；
 * windows-account=Windows 隐藏账户沙箱（M4 预留）。可选字段，旧服务端缺省。
 */
export const EnforcementSchema = Type.Optional(
  Type.Union([
    Type.Literal("direct"),
    Type.Literal("seatbelt"),
    Type.Literal("windows-account"),
  ])
);

/** 硬底线命中标记（M5 审计面）：存在即该调用被强制挂起人工审批，任何模式不可跳过 */
export const HardFloorMarkSchema = Type.Optional(Type.Literal("hard-floor"));

export const ToolCallStartEventSchema = Type.Object({
  type: Type.Literal("tool_call_start"),
  seq: SeqField,
  messageId: Type.String(),
  toolCallId: Type.String(),
  toolName: Type.String(),
});

export const ToolCallArgsDeltaEventSchema = Type.Object({
  type: Type.Literal("tool_call_args_delta"),
  seq: SeqField,
  toolCallId: Type.String(),
  partialArgs: Type.Record(Type.String(), Type.Unknown()),
});

export const ToolCallExecutingEventSchema = Type.Object({
  type: Type.Literal("tool_call_executing"),
  seq: SeqField,
  toolCallId: Type.String(),
  toolName: Type.String(),
  args: Type.Record(Type.String(), Type.Unknown()),
});

export const ToolCallResultEventSchema = Type.Object({
  type: Type.Literal("tool_call_result"),
  seq: SeqField,
  toolCallId: Type.String(),
  toolName: Type.String(),
  status: Type.Union([Type.Literal("done"), Type.Literal("error")]),
  data: Type.Optional(Type.Unknown()),
  error: Type.Optional(Type.String()),
  /** M5 审计面：执行环境级别（旧服务端缺省，前端按 direct 呈现） */
  enforcement: EnforcementSchema,
  /** M5 审计面：硬底线命中标记 */
  floor: HardFloorMarkSchema,
});

export const UsageEventSchema = Type.Object({
  type: Type.Literal("usage"),
  seq: SeqField,
  /** 本步发送的全部上下文（含重发历史）——窗口占用口径，非跨步累加的计费口径 */
  promptTokens: Type.Number(),
  /** 本步模型输出 token */
  completionTokens: Type.Number(),
  /** promptTokens + completionTokens（本步完成后的上下文占用） */
  totalTokens: Type.Number(),
  /** 生效模型配置声明的上下文窗口（若有） */
  contextWindow: Type.Optional(Type.Number()),
  /** 协议级分段估算（system/history/tools），前端仪表据此渲染分段格子；旧版本服务端可缺省 */
  parts: Type.Optional(Type.Array(UsageContextPartSchema)),
  /** 思考/推理 token（分档计价数据源；端点不提供可缺省，能力运行时 P1） */
  reasoningTokens: Type.Optional(Type.Number()),
  /** Prompt Cache 命中读取 token（同上） */
  cachedTokens: Type.Optional(Type.Number()),
  /** Prompt Cache 写入 token（Anthropic cache_creation；端点不提供可缺省） */
  cacheCreationTokens: Type.Optional(Type.Number()),
});

export const SuspendedEventSchema = Type.Object({
  type: Type.Literal("suspended"),
  seq: SeqField,
  actionId: Type.String(),
  toolName: Type.String(),
  args: Type.Record(Type.String(), Type.Unknown()),
  timeoutMs: Type.Number(),
  /**
   * 被挂起工具声明的风险级别（透传 HarnessTool.riskLevel；可选 = 向后兼容）。
   * 前端审批卡增形据此呈现真实级别，缺省时保守回退 high（老 server 无此字段）。
   */
  riskLevel: Type.Optional(
    Type.Union([Type.Literal("low"), Type.Literal("medium"), Type.Literal("high")])
  ),
  /** M5 审计面：执行环境级别（旧服务端缺省） */
  enforcement: EnforcementSchema,
  /** M5 审计面：硬底线命中标记——前端据此隐藏「本会话总是允许」入口 */
  floor: HardFloorMarkSchema,
});

export const TrajStreamEnvelopeSchema = Type.Object({
  type: Type.Literal("traj"),
  seq: SeqField,
  /** 单条轨迹事件（对齐 dsh 三泳道台账），实时追加到当前 assistant turn */
  event: TrajStreamEventSchema,
});

export const ResumedEventSchema = Type.Object({
  type: Type.Literal("resumed"),
  seq: SeqField,
  actionId: Type.String(),
  payload: Type.Unknown(),
});

export const TurnEndEventSchema = Type.Object({
  type: Type.Literal("turn_end"),
  seq: SeqField,
  stepCount: Type.Number(),
  durationMs: Type.Number(),
});

/** TASK-054：轮次开始控制事件（先于首个数据事件，前端据此进入 loading 态） */
export const TurnStartEventSchema = Type.Object({
  type: Type.Literal("turn_start"),
  seq: SeqField,
  turnId: Type.String(),
  startedAt: Type.Number(),
  /** v0.14 转正（TASK-101）：mid-turn resume 归因——本轮自 checkpoint 续跑（前端徽标数据源） */
  resumed: Type.Optional(Type.Boolean({ description: "本轮是否为 checkpoint 续跑" })),
  resumedCheckpointId: Type.Optional(
    Type.String({ description: "续跑起点 checkpoint id（与 ops 台账 TURN_RESUMED 同源）" })
  ),
  /**
   * 轮次来源（envoy-event-queue-design.md）：system = 编排系统注入（auto-turn 事件通知），
   * 缺省 user。渲染层据此分型（通知样式 vs 用户气泡）——语义在数据层有类型化载体，
   * 渲染层不靠文本前缀猜测。
   */
  source: Type.Optional(
    Type.Union([Type.Literal("user"), Type.Literal("system")], {
      description: "轮次来源：system = 编排系统注入（auto-turn），缺省 user",
    })
  ),
});

/** TASK-054：中止控制事件（取代假 text_delta 斜体文案；reason 对齐看门狗/顶替/恢复/预算熔断标记） */
export const AbortedEventSchema = Type.Object({
  type: Type.Literal("aborted"),
  seq: SeqField,
  turnId: Type.Optional(Type.String()),
  reason: Type.Union([
    Type.Literal("user"),
    Type.Literal("timeout"),
    Type.Literal("preempt"),
    Type.Literal("process_restart"),
    Type.Literal("token_budget"),
  ]),
});

export const ErrorEventSchema = Type.Object({
  type: Type.Literal("error"),
  seq: SeqField,
  message: Type.String(),
  code: Type.Optional(Type.String()),
});

// ==========================================
// 事件 Schema 注册表与联合
// ==========================================

/** 事件名 → schema 注册表：新增事件必须在此登记（类型与运行时校验同步生效） */
export const HarnessStreamEventSchemas = {
  thought_delta: ThoughtDeltaEventSchema,
  text_delta: TextDeltaEventSchema,
  ui_agent_plan: UiAgentPlanEventSchema,
  ui_code_diff: UiCodeDiffEventSchema,
  ui_terminal_log: UiTerminalLogEventSchema,
  ui_metric_chart: UiMetricChartEventSchema,
  tool_call_start: ToolCallStartEventSchema,
  tool_call_args_delta: ToolCallArgsDeltaEventSchema,
  tool_call_executing: ToolCallExecutingEventSchema,
  tool_call_result: ToolCallResultEventSchema,
  usage: UsageEventSchema,
  suspended: SuspendedEventSchema,
  traj: TrajStreamEnvelopeSchema,
  resumed: ResumedEventSchema,
  turn_end: TurnEndEventSchema,
  turn_start: TurnStartEventSchema,
  aborted: AbortedEventSchema,
  error: ErrorEventSchema,
} as const;

export type HarnessStreamEventType = keyof typeof HarnessStreamEventSchemas;

export const HarnessStreamEventSchema = Type.Union([
  ThoughtDeltaEventSchema,
  TextDeltaEventSchema,
  UiAgentPlanEventSchema,
  UiCodeDiffEventSchema,
  UiTerminalLogEventSchema,
  UiMetricChartEventSchema,
  ToolCallStartEventSchema,
  ToolCallArgsDeltaEventSchema,
  ToolCallExecutingEventSchema,
  ToolCallResultEventSchema,
  UsageEventSchema,
  SuspendedEventSchema,
  TrajStreamEnvelopeSchema,
  ResumedEventSchema,
  TurnEndEventSchema,
  TurnStartEventSchema,
  AbortedEventSchema,
  ErrorEventSchema,
]);

/** 事件契约类型（唯一事实来源 = schema） */
export type HarnessStreamEvent = Static<typeof HarnessStreamEventSchema>;

// ==========================================
// 运行时校验入口
// ==========================================

export interface StreamEventValidationError {
  /** JSON Pointer 形态的错误路径，如 "/promptTokens" */
  path: string;
  message: string;
}

/** 事件是否满足流契约（非严格：允许多余字段，拒绝漏字段/类型错发） */
export function validateHarnessStreamEvent(event: unknown): boolean {
  return Value.Check(HarnessStreamEventSchema, event);
}

/**
 * 校验失败详情（供测试断言与日志），通过时返回空数组。
 * 已知事件名时按注册表成员 schema 精确校验（错误路径到字段级，
 * 如 "/promptTokens"）；未知事件名回落 union 级校验（根路径）。
 */
export function getHarnessStreamEventErrors(event: unknown): StreamEventValidationError[] {
  const member =
    typeof event === "object" && event !== null && "type" in event
      ? HarnessStreamEventSchemas[(event as { type: string }).type as HarnessStreamEventType]
      : undefined;
  const schema = member ?? HarnessStreamEventSchema;
  return [...Value.Errors(schema, event)].map((e) => ({
    path: e.path,
    message: e.message,
  }));
}
