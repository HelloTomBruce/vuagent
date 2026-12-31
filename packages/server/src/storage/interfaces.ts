/**
 * 存储层核心领域实体定义 (Domain Entities)
 */

import type {
  InputModality,
  ModelCapabilities,
  ModelParameters,
  ProviderKind,
} from "@vuagent/protocol";

// 能力契约的唯一事实源在 @vuagent/protocol；这里 re-export 保持既有 import 路径可用
export type { InputModality, ModelCapabilities, ModelParameters, ProviderKind };
export { PROVIDER_KINDS, isProviderKind } from "@vuagent/protocol";

export type WorkspacePermission = "read-only" | "read-write" | "danger";

export interface WorkspaceEntity {
  id: string;
  name: string;
  rootPath: string; // 绝对路径
  permission: WorkspacePermission;
  ignorePatterns?: string[];
  systemInstruction?: string;
  createdAt: number;
  updatedAt: number;
}

/**
 * 供应商实体：端点 + 凭证 + 协议，1:N 挂载多个模型。
 * 凭证只在此层存储一次，同供应商下的所有模型复用。
 */
export interface ProviderEntity {
  id: string;
  /** 显示名，如「DeepSeek 官方」 */
  name: string;
  /** 供应商类型：决定默认 baseUrl 与协议路由 */
  provider: ProviderKind;
  baseUrl?: string;
  apiKey?: string; // 服务端安全存储；HTTP 回显一律经 sanitizeProvider 脱敏
  /** 该供应商下所有模型的默认参数（模型可覆盖） */
  parameters?: ModelParameters;
  createdAt: number;
  updatedAt: number;
}

/**
 * 模型实体（沿用 model_profiles 集合名以兼容存量数据）。
 *
 * 与 ProviderEntity 的关系：providerId 存在时，baseUrl/apiKey 从 provider 继承
 * （模型上即便残留也以 provider 为准）；providerId 缺失表示「遗留内联配置」，
 * 由迁移逻辑在首次读取时归并到自动创建的 provider 下。
 */
export interface ModelProfileEntity {
  id: string;
  /** 所属供应商；缺失 = 遗留内联配置（等待迁移归并） */
  providerId?: string;
  name: string;
  provider: ProviderKind;
  model: string;
  baseUrl?: string;
  apiKey?: string; // 服务端安全存储；HTTP 查询/回显接口一律经 sanitizeModelProfile 脱敏（maskedApiKey，保留末 4 位），明文只在服务端内部使用
  /** 生效上下文窗口（capabilities.contextWindow 的扁平镜像，兼容既有读取方） */
  contextWindow?: number;
  /**
   * @deprecated 只用于兼容早期落库数据。
   * 写入路径统一归一到 parameters.temperature（由 SettingsRepository 的
   * normalizeProfileInput 处理），读取时 hydrateProfile 会把它并入 parameters。
   * 新代码请读 parameters.temperature。
   */
  temperature?: number;
  /** 结构化能力元数据（P0） */
  capabilities?: ModelCapabilities;
  parameters?: ModelParameters;
  isDefault?: boolean;
  createdAt: number;
  updatedAt: number;
}

export type SessionStatus = "active" | "paused" | "finished" | "error";

/* ==========================================================================
   模式（mode-profile-design.md §2）：会话可选的场景预设包。
   纯加法演进：没有 modeId 的会话走全局配置兜底，行为与既有逐字节一致。
   ========================================================================== */

/** 引用面（工具/技能/MCP 通用）：enabled 白名单与 disabled 黑名单互斥（校验器拒收双填） */
export interface ModeRefSet {
  enabled?: string[];
  disabled?: string[];
}

export interface ModeToolSet extends ModeRefSet {
  /** 管家工具集注入（steward 模式专用；注入 tools/steward + 裁剪 bash_run/fs_write） */
  stewardToolset?: true;
}

export interface ModeExecutionOverrides {
  bashEnvPolicy?: "safe" | "strict" | "inherit";
  sandboxNetworkProfile?: "allowlist" | "open";
}

export interface ModeEntity {
  id: string;
  name: string;
  description?: string;
  /** 内置模式：拒删拒改（global / steward） */
  builtin?: true;
  /** 会话可选（默认 true）；steward=false 仅系统面（IM 通道）使用，API 校验器强制 */
  selectable?: boolean;
  tools?: ModeToolSet;
  skills?: ModeRefSet;
  mcp?: ModeRefSet;
  /** 面语义标记（2026-12-31）：true = 工具面/MCP 面按工具级分治（mode.mcp 存 MCP
   *  工具名，工具面只门控非 MCP 工具）；缺省 = 旧口径（工具面白名单同时门控 MCP
   *  工具，mcp 引用只用于服务端 brief）。新编辑器保存时写入。 */
  mcpToolRefs?: true;
  /** 缺省模型档案（会话未显式指定 activeModelProfileId 时用） */
  modelProfileId?: string;
  /** 缺省权限档（会话未显式指定 permission 时用） */
  permission?: "review" | "auto" | "readonly";
  /** 附加 systemContext（模式指令，追加在既有 system prompt 之后） */
  systemContext?: string;
  execution?: ModeExecutionOverrides;
  createdAt: number;
  updatedAt: number;
  /** 读接口附带（不落库）：与全局注册表比对出的失效引用（mode-profile-design §7.5） */
  staleRefs?: { tools: string[]; skills: string[]; mcp: string[] };
}

export interface CheckpointEntity {
  id: string;
  turnId: string;
  stepIndex: number;
  messagesSnapshot: unknown[];
  variableSnapshot?: Record<string, unknown>;
  snapshotAt: number;
}

/**
 * checkpoint 元数据（0.7.0 W2 拆行存储）：checkpoint 落独立集合
 * `session_checkpoints`（append-only，含 messagesSnapshot 大对象）后，
 * turn 行只保留这个轻量子集——详情接口与历史回放不再背快照。
 * 兼容：CheckpointMeta ⊂ CheckpointEntity，旧客户端读 id/length 语义不变。
 */
export interface CheckpointMeta {
  id: string;
  /** 所属轮次（跨 turn 按 cpId 反查 / resume 定位点查都依赖它） */
  turnId: string;
  stepIndex: number;
  snapshotAt: number;
}

/**
 * 旧数据形态：turn 行内联的完整 checkpoint（含快照）。
 * 拆行前写入的行、以及 `VUAGENT_CHECKPOINT_STORE=inline` 回退期写入的行都是这个形态；
 * `TurnEntity.checkpoints` 在声明上是 CheckpointMeta[]（拆行后的权威形态），
 * 因此读旧数据必须先过 isFullCheckpoint() 收窄——不要用裸 `as` 掩盖这个边界。
 */
export type LegacyCheckpoint = CheckpointEntity;

/** 运行时收窄：该元素是否携带快照（= 旧内联形态） */
export function isFullCheckpoint(cp: CheckpointMeta | CheckpointEntity): cp is CheckpointEntity {
  return Array.isArray((cp as CheckpointEntity).messagesSnapshot);
}

/** 抽取元数据（写路径与旧数据读路径统一走这里，避免散落手搓） */
export function toCheckpointMeta(cp: CheckpointMeta): CheckpointMeta {
  return { id: cp.id, turnId: cp.turnId, stepIndex: cp.stepIndex, snapshotAt: cp.snapshotAt };
}

export interface TurnEntity {
  id: string;
  sessionId: string;
  prompt: string;
  /**
   * 本轮附件元数据（回显用，TASK-050）：只存 {name, kind, size}，不存内容——
   * sessions 是单文档内嵌 turns 的存储形态，base64 落库会把会话文档撑到不可用。
   * 图片内容经 /api/chat images 字段进 content parts；文本附件内联进 prompt。
   */
  attachments?: Array<{ name: string; kind: "image" | "file"; size: number }>;
  content?: string; // 助手回答正文 Markdown
  thought?: string; // 思考过程
  cards?: Array<{
    id: string;
    type: string;
    data: any;
  }>;
  plan?: {
    title: string;
    steps: Array<{
      id: string;
      title: string;
      status: "pending" | "running" | "done" | "error";
      duration?: number;
    }>;
  };
  status: "running" | "suspended" | "done" | "error";
  /** 终态成因说明：执行错误消息 / process_restart（进程重启恢复标记，TASK-049）等 */
  errorMessage?: string;
  /** R8：中止成因（user/timeout/preempt/process_restart/token_budget），历史恢复呈现中止徽标；
   *  与 status 正交——优雅中止以 done 落库、异常中止以 error 落库，均有此标记 */
  abortedReason?: "user" | "timeout" | "preempt" | "process_restart" | "token_budget";
  /** 轮次收尾形态：explicit（finish_task 显式宣告）/ natural（自然停机）/ truncated（步数耗尽）；中止时无此标记 */
  finishReason?: "explicit" | "natural" | "truncated";
  stepCount: number;
  /**
   * ⚠️ 0.7.0 W2 语义变更：checkpoint **元数据**数组（CheckpointMeta，无快照）。
   * 完整快照（含 messagesSnapshot）落独立集合 session_checkpoints（append-only）；
   * 本字段与 checkpointCount 由 appendCheckpoint 同事务维护。
   * 遗留形态（旧数据 / VUAGENT_CHECKPOINT_STORE=inline）：仍为完整 CheckpointEntity[]
   * 且无 checkpointsSplit 标记——读路径按该标记双形态兼容。
   */
  checkpoints: CheckpointMeta[];
  /** checkpoint 总数（含已拆行的）：recovery 等只数条数的路径免读数组 */
  checkpointCount?: number;
  /** 该轮是否出现过图片输入（收尾算好）：历史重建的「[图片] 占位」判定不再读快照（TASK-083） */
  hasImages?: boolean;
  /** turn 级迁移标记：true = checkpoints 已全部落 session_checkpoints 集合 */
  checkpointsSplit?: boolean;
  telemetry?: {
    durationMs: number;
    ttftMs?: number;
    totalTokens?: number;
    promptTokens?: number;
    completionTokens?: number;
    /** 本 turn 最后一步的真实上下文占用（最后一步 prompt + completion），供前端加载历史时水合仪表 */
    contextTokens?: number;
    laneEventsCount: number;
    /** 三泳道轨迹事件明细（detail/result 已截断），供前端 turn 内联轨迹渲染 */
    events?: Array<{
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
    }>;
  };
  createdAt: number;
  completedAt?: number;
}

/**
 * 手动压缩记录（TASK-008）：一次「压缩对话」操作的持久化元数据。
 * 下一轮 runTurn 重建历史时，前 compactedTurnCount 轮不入上下文，
 * 改为注入 summary 占位消息，使上下文占用断崖回落。
 */
export interface SessionCompactionEntity {
  /** 累计被折叠为摘要的轮次数（session.turns 前 N 轮） */
  compactedTurnCount: number;
  /** 注入到上下文开头的摘要文本（role:user 占位消息内容） */
  summary: string;
  /** 本次压缩落库的 compaction checkpoint id */
  checkpointId: string;
  /** 压缩前上下文占用估算（tokens） */
  beforeTokens: number;
  /** 压缩后上下文占用估算（tokens） */
  afterTokens: number;
  /** 压缩时间戳 */
  compactedAt: number;
}

/**
 * 模型自管上下文 · 归档记录（TASK-105，方案见
 * docs/design/model-managed-context-implementation-plan.md §3.2）：
 * 模型经 context_archive 折叠一段轮次区间后落库的事实源——历史重建按
 * [fromTurn, toTurn] 跳过原始轮次、按 createdAt 序注入摘要 stub（CTX-C）；
 * originalMessages 保留原文使折叠完全可逆（context_recall 找回）。
 * 与 SessionCompactionEntity（/compact 手动通道）并存、互不干扰。
 */
export interface ContextArchiveEntity {
  id: string;
  /** 覆盖的 session.turns 轮次区间（闭区间，由块锚定比对得出） */
  fromTurn: number;
  toTurn: number;
  /** 模型亲自撰写的该段历史摘要（stub 正文组成部分） */
  summary: string;
  /** 归档标签（kebab-case，供 recall 检索），≤5 个 */
  tags: string[];
  /** 归档时刻的原文消息（已过 sanitize 降级口径，图片为 [图片] 占位） */
  originalMessages: unknown[];
  /** 归档前/后整个上下文的占用估算（tokens），审计与 UI 用 */
  beforeTokens: number;
  afterTokens: number;
  createdAt: number;
}

export interface SessionEntity {
  id: string;
  workspaceId: string;
  title: string;
  status: SessionStatus;
  activeModelProfileId?: string;
  /** 本会话生效的权限模式（review | auto | readonly），随会话持久化 */
  permission?: string;
  /**
   * 会话级审批白名单（M5 自主权阶梯 / sandbox-hardfloor-plan §8）：
   * 用户在审批卡上显式选择「本会话总是允许此工具」的工具名集合。
   * 会话结束即失效（随会话行存续）；**硬底线永不进此表**——服务端写前复判
   * （evaluateHardFloor），守卫链亦以 floor 优先于白名单。
   * 可选字段，旧数据无此字段即空表，零迁移。
   */
  approvalAllowlist?: string[];
  /** 已置顶（前端会话列表排序用，随会话持久化） */
  pinned?: boolean;
  /**
   * 模式绑定（mode-profile-design.md §4，纯加法演进）：undefined/global = 走
   * 全局配置兜底（行为与既有逐字节一致）。steward 模式不可选（API 校验器强制）。
   */
  modeId?: string;
  systemContext?: string;
  turns: TurnEntity[];
  /**
   * TASK-092 存储元数据：行存储形态下的轮次计数（主文档不再内联 turns）。
   * 写路径维护（appendTurn 递增 / 迁移搬库时赋初值）；读路径仅作 append 分配
   * index 的依据，不参与业务语义。旧格式文档（内联 turns）无此字段。
   */
  turnCount?: number;
  /**
   * TASK-092 拆表迁移的显式存储标记：true = 本文档 turns 已拆行存储
   * （session_turns 集合）。仓储以「标记在不在」判定迁移状态，不再以
   * 「内联非空 turns」猜测旧格式——assemble 水合出的实体会被该启发式
   * 永远误判为 legacy（存储域审查 C2/R1 的根因）。
   * 仅 ensureMigrated（首写搬库）写入；旧格式文档无此字段，写路径透传保留。
   */
  turnsSplit?: boolean;
  /** 最近一次手动压缩记录（TASK-008），历史重建时据此折叠轮次并注入摘要 */
  compaction?: SessionCompactionEntity;
  /**
   * 模型自管归档记录（TASK-105）：投影事实源——历史重建按记录跳轮注入 stub，
   * checkpoint 快照只是加速缓存；原文随记录持久化保证 recall 可逆。
   * 可选字段，旧数据无此字段即无归档，零迁移。
   */
  archives?: ContextArchiveEntity[];
  createdAt: number;
  updatedAt: number;
}
