import type { TSchema } from "@sinclair/typebox";
import type { WorkspaceEntity, ModelProfileEntity } from "../storage/interfaces.js";
import type { ActionHub } from "./action-hub.js";
import type { UIComponentInteraction } from "@vuagent/protocol";
import type { ContextHandle } from "./context-handle.js";
import type { ServerCopyFn } from "../locale/index.js";

/**
 * Harness 标准事件流 (HarnessStreamEvent)
 * 契约统一：事件定义迁移至 @vuagent/protocol（TASK-002），此处 re-export 保持既有导入路径兼容
 */
export type {
  HarnessStreamEvent,
  UiComponentRenderResult,
} from "@vuagent/protocol";

/**
 * 工具风险等级
 */
export type ToolRiskLevel = "low" | "medium" | "high";

/**
 * 工具所属域分类，用于场景 Profile 过滤与延迟加载分组
 */
export type ToolCategory = "system" | "web" | "control" | "ui" | "mcp" | "custom";

/**
 * 延迟加载工具摘要（用于系统提示词简洁目录与 tool_search）
 */
export interface DeferredToolSummary {
  name: string;
  description: string;
  category?: ToolCategory;
}

/**
 * 轮内延迟加载激活句柄（由 agent-loop 按轮构造，tool_search 消费）
 */
export interface ToolActivationHandle {
  listDeferred(): DeferredToolSummary[];
  activate(input: { query?: string; names?: string[]; limit?: number }): {
    activated: Array<{ name: string; description: string }>;
    alreadyActive: string[];
    notFound: string[];
  };
}

/**
 * 工具上下文
 */
export interface ToolExecutionContext<T = Record<string, unknown>> {
  toolCallId: string;
  args: T;
  workspace: WorkspaceEntity;
  actionHub: ActionHub;
  abortSignal: AbortSignal;
  /**
   * 当前会话 id（envoy 编排工具组归因用，orchestration-p1-design.md §1）：
   * dispatch_mission 据此挂 lineage.parentSessionId，get_missions 据此过滤台账；
   * 既有工具不消费（可选字段，零迁移）。
   */
  sessionId?: string;
  /**
   * 当前 agent 轮次的上下文操作句柄（模型自管上下文，TASK-104）：
   * agent-loop 每轮构造并经 ToolStepExecutorDeps 逐调用透传——并发轮次天然按调用隔离；
   * context.* 工具据此操作 in-flight 上下文，其余工具为 undefined（轮外 fail-closed）。
   */
  contextHandle?: ContextHandle;
  /**
   * 当前轮次的延迟工具激活句柄（启用 deferredLoading 时由 agent-loop 构造透传）；
   * tool_search 工具据此按需激活未暴露完整 schema 的延迟工具。
   */
  toolActivationHandle?: ToolActivationHandle;
  /**
   * 当前请求语言的取词器（i18n Phase 3，Accept-Language 解析结果，经 executor 透传）；
   * 工具内用户可见 hint/error 文案据此取词。缺省回退 zh-CN 默认目录（零行为变化）。
   */
  t?: ServerCopyFn;
}

/**
 * 工具定义规范
 */
export interface HarnessTool<T = Record<string, unknown>> {
  name: string;
  description: string;
  parameters: TSchema | Record<string, unknown>;
  riskLevel?: ToolRiskLevel;
  requiresApproval?: boolean;
  /**
   * 声明式元数据：该工具是否会写工作区（写文件 / 执行命令等副作用）。
   * read-only 模式与 read-only 工作区的权限闸门据此判定（TASK-012），
   * 取代按工具名字符串黑名单的脆弱实现 —— 带写副作用的工具必须显式声明 true。
   */
  writesWorkspace?: boolean;
  /** 工具所属域分类（缺省按 custom 处理） */
  category?: ToolCategory;
  /** 是否支持在 deferredLoading 模式下延迟加载（缺省 false） */
  deferrable?: boolean;
  /**
   * 目录摘要（可选）：延迟加载目录（deferred tools block）的一句话触发条件。
   * 未提供时 buildDeferredToolsBlock 回退取 description 首行（截断 120 字符）。
   */
  catalogSummary?: string;
  /**
   * 交互能力声明（TASK-088 协议 / TASK-089 server 透传，可选）：
   * 声明后该工具的挂起回传按信封契约（parseUIActionPayload）解析，
   * 工具结果走「语义摘要 + JSON 附录」双层 content；未声明工具的结果消息逐字节不变。
   */
  interaction?: UIComponentInteraction;
  execute: (ctx: ToolExecutionContext<T>) => Promise<unknown>;
}

/**
 * envoy 预算软着陆（envoy-budget-softlanding-design.md §4）：预算维度用量快照。
 * 请求方（envoy executor）据此渲染询问 payload；limit 为 0/undefined 的维度不参与检查。
 */
export interface BudgetUsageSnapshot {
  steps: { used: number; limit: number };
  runTokens?: { used: number; limit: number };
  costUsd?: { used: number; limit: number };
  wallMs: { used: number; limit?: number };
}

/**
 * budget_request 裁决结果：approve 携带 patch 后的**绝对上限**（非相对增量，
 * 校验钳制与 dispatch 的 BUDGET_PARAM 同规则）；deny = 软着陆收尾。
 */
export interface BudgetGateDecision {
  decision: "approve" | "deny";
  budgetPatch?: Partial<{
    maxSteps: number;
    maxRunTokens: number;
    timeoutMs: number;
    maxCostUsd: number;
  }>;
}

/**
 * 预算闸门（可选，仅 envoy executor 注入；缺省 = 普通会话零行为变化）：
 * 任一预算维度越过预警线（80%）时 agent-loop 在步边界调用一次，挂起等待
 * 派发方裁决（approve = 原地放宽上限续跑 / deny = 软着陆收尾）。挂起语义
 * （ActionHub 询问 / 超时）由实现方负责；agent-loop 负责 watchdog 暂停顺延、
 * patch 落地与软着陆注入。
 *
 * cost 维度（costUsd/costProvider）收拢在闸门对象内（TASK-175 接口收敛）：
 * 单独传上限而无数据源的非法组合不再可表示——cost 维度启用当且仅当
 * costUsd > 0 且 costProvider 已提供。
 */
export interface BudgetGate {
  onRequestBudgetTopUp(usage: BudgetUsageSnapshot): Promise<BudgetGateDecision>;
  /** cost 硬闸上限（USD）；0/缺省 = cost 维度不参与 */
  costUsd?: number;
  /** cost 硬闸数据源（步边界调用，可异步；envoy 从 cost_records SQL 聚合） */
  costProvider?: () => number | Promise<number>;
}

/**
 * 单轮执行请求入参
 */
export interface AgentTurnRequest {
  sessionId: string;
  workspaceId: string;
  prompt: string;
  permission?: "auto" | "review" | "read-only" | "readonly";
  modelProfileId?: string;
  /**
   * 模式附加 systemContext（mode-profile-design.md §4，纯加法）：chat 路由按
   * 会话 modeId 解析后传入，追加在 session.systemContext 之后；不传 = 行为不变。
   */
  modeSystemContext?: string;
  modelOverride?: Partial<ModelProfileEntity>;
  maxSteps?: number;
  /**
   * 请求级单轮 token 预算覆盖（评测 runner 的成本硬闸，对齐 maxSteps/timeoutMs
   * 先例）：解析链 请求级 > 配置中心 execution.maxRunTokens > 内置默认；
   * 0 = 不限（与配置语义一致）。仅显式传出生效，缺省行为与历史逐字节一致。
   */
  maxRunTokens?: number;
  timeoutMs?: number;
  /**
   * 预算闸门（envoy 预算软着陆，budget-softlanding-design §4）：仅 envoy executor 注入。
   * 提供后 agent-loop 在步边界检查预算水位（80% 预警 → 询问挂起 → patch 续跑/软着陆）；
   * cost 维度上限与数据源随闸门对象携带（costUsd/costProvider）。不传时全部
   * 预算行为与历史逐字节一致。
   */
  budgetGate?: BudgetGate;
  /**
   * TASK-058：轮次 ID 单一事实来源。经 hub 开轮时由 spawnRun 生成后传入，
   * 使 hub aborted/ops 事件、loop turn_start/落库 turnId、ops 台账全链路一致；
   * 缺省（直接调用 runTurn）时 agent-loop 回落自生成，兼容旧调用方。
   */
  turnId?: string;
  /**
   * 能力驱动的推理档位（能力运行时 P1）：请求级用户选择。
   * 保守策略——仅当生效档案声明 capabilities.reasoning.supported 且档位
   * 在 supportedEfforts 集合内时注入请求（reasoning_effort / thinking budget），
   * 否则静默忽略，行为与未携带时完全一致。
   */
  reasoningEffort?: string;
  /**
   * 本轮图片附件（能力运行时 P2 视觉通道）：base64（无 data: 前缀）。
   * 路由层已做结构校验与能力门禁（未声明图片输入的模型直接 400）；
   * agent-loop 将其组装为本轮 user 消息的 content parts。
   */
  images?: TurnImageInput[];
  /**
   * 附件元数据（TASK-050 回显）：全部附件（图片 + 文本文件）的名字/类型/大小，
   * 仅用于 TurnEntity 落库与前端历史占位渲染，不参与请求构造。
   */
  attachments?: Array<{ name: string; kind: "image" | "file"; size: number }>;
  /** 请求级工具白名单（仅允许列表内工具；与全局禁用、只读隐藏取交集） */
  allowedTools?: string[];
  /** 请求级工具黑名单（与全局禁用集取并集） */
  disabledTools?: string[];
  /**
   * TASK-101（v0.14 转正）：从指定 checkpoint 快照重建历史起点续跑。
   * 显式 opt-in——请求不携带时零行为差异；快照缺失回落常规 history-builder
   * 口径（不报错）。语义与边界见 docs/design/mid-turn-resume.md。
   */
  resumeFromCheckpointId?: string;
  /**
   * TASK-101（v0.14 转正）：声明式副作用豁免清单（重放策略）。
   * 清单内工具在续跑中被模型重发且 (name, args) 与快照内调用一致时，
   * 直接回放快照内原值结果、不重发给实际执行器（幂等工具的确定性重放）；
   * 缺省空 = 全部真实重发（保守默认，诚实语义不稀释）。
   */
  resumeSideEffectFreeTools?: string[];
}

/** 图片附件入参：结构校验见 /api/chat 路由（张数/大小/类型白名单） */
export interface TurnImageInput {
  name: string;
  mediaType: "image/png" | "image/jpeg" | "image/webp" | "image/gif";
  /** base64 编码内容（不带 data: 前缀），解码后 ≤5MB */
  data: string;
}
