/**
 * stream-domain 契约类型（console/types.ts 契约段上移，S2）：
 * 多会话数据域的视图模型——TurnView/ActionCard/TurnBlock/会话与模型条目。
 *
 * 依赖口径：
 * - @vuagent/protocol：流事件契约唯一事实源（type-only，可擦除）；
 * - @vuagent/ui：PlanStep/TrajEvent 协议形状类型（type-only 豁免，评审 §4.4——
 *   强行上移需动 ui 已发布契约，收益不抵）。
 * 产品态静态配置（模型兜底列表/权限档展示/供应商预设）留 console/types.ts，
 * 不属数据域。
 */
import type { HarnessStreamEvent, InputModality, ModelCapabilities } from "@vuagent/protocol";
import type { PlanStep, TrajEvent } from "@vuagent/ui";

export type { HarnessStreamEvent, PlanStep, TrajEvent, InputModality, ModelCapabilities };

export interface WorkspaceItem {
  id: string;
  name: string;
  rootPath: string;
  permission: "read-only" | "read-write" | "danger";
  createdAt: number;
  updatedAt: number;
}

/** 模式引用面（工具/技能/MCP 通用）：enabled 与 disabled 互斥（服务端校验器拒收双填） */
export interface ModeRefSet {
  enabled?: string[];
  disabled?: string[];
}

/** 模式实体（mode-profile-design.md §2）：会话可选的场景预设包 */
export interface ModeItem {
  id: string;
  name: string;
  description?: string;
  builtin?: true;
  /** 会话可选（默认 true）；steward=false 仅系统面使用 */
  selectable?: boolean;
  tools?: ModeRefSet & { stewardToolset?: true };
  skills?: ModeRefSet;
  mcp?: ModeRefSet;
  /** 面语义标记：true = 工具面/MCP 面按工具级分治（新编辑器保存写入）；缺省 = 旧口径 */
  mcpToolRefs?: true;
  modelProfileId?: string;
  permission?: string;
  systemContext?: string;
  execution?: { bashEnvPolicy?: string; sandboxNetworkProfile?: string };
  createdAt: number;
  updatedAt: number;
  /** 读接口附带（不落库）：与全局注册表比对出的失效引用 */
  staleRefs?: { tools: string[]; skills: string[]; mcp: string[] };
}

export interface SessionItem {
  id: string;
  workspaceId: string;
  title: string;
  status: "active" | "archived";
  archived?: boolean;
  createdAt: number;
  updatedAt: number;
  activeModelProfileId?: string;
  /** 本会话绑定的权限模式（review | auto | readonly），随会话持久化 */
  permission?: string;
  /**
   * 模式绑定（mode-profile-design.md，纯加法）：undefined = 走全局配置兜底；
   * console 侧栏据此显示模式徽标（P0-b），未消费方零影响。
   */
  modeId?: string;
  /** 已置顶（列表排序由前端负责：置顶会话浮到分组最前） */
  pinned?: boolean;
  /** 主轮次在途（executionHub 真值；断裂4/TASK-167 与特使存活分维度） */
  isRunning?: boolean;
  /** 特使子进程存活/挂起（supervisor 真值；与 isRunning 并列不合并） */
  envoyAlive?: boolean;
  turns?: TurnView[];
}

export interface ModelProfileItem {
  id: string;
  /** 所属供应商；缺失表示遗留内联配置 */
  providerId?: string;
  name: string;
  provider: string;
  model: string;
  baseUrl?: string;
  apiKey?: string;
  /** 服务端脱敏回显的掩码（保留末 4 位）；明文 apiKey 不再返回前端（TASK-011） */
  maskedApiKey?: string;
  contextWindow?: number;
  /** 结构化能力元数据（P0） */
  capabilities?: ModelCapabilities;
  /** @deprecated 服务端会归一到 parameters.temperature；仅用于表单回填 */
  temperature?: number;
  isDefault?: boolean;
}

/** 供应商：端点 + 凭证，1:N 挂载模型 */
export interface ProviderItem {
  id: string;
  name: string;
  provider: string;
  baseUrl?: string;
  apiKey?: string;
  maskedApiKey?: string;
  parameters?: { temperature?: number; maxTokens?: number; topP?: number; [k: string]: unknown };
  /** 服务端随列表一起下发的归属模型（GET /api/settings/providers 内联） */
  models?: ModelProfileItem[];
  createdAt?: number;
  updatedAt?: number;
}

export interface ActionCard {
  id: string;
  type:
    | "approval"
    | "diff"
    | "terminal"
    | "metric"
    | "checkpoint"
    | "tree"
    | "trajectory"
    /** 工具调用链卡片（tool_call_start → args_delta → executing → result 全生命周期） */
    | "toolcall"
    /** ui_* 契约工具持久化卡：{component, props} 原始载荷，CardRenderer 按组件名动态分发 */
    | "ui"
    /** TASK-092：ui_form（L2 值采集）专用表单卡，值以信封回传（suspended/resumed HITL 流） */
    | "form";
  data: any;
}

/**
 * 消息输出时序块（plan.md 设计的混排模型落地）
 * 思考段/文本/卡片按真实输出顺序交错：每遇到工具调用边界，当前思考段封段插入
 * blocks（思考₁ → 工具₁ → 思考₂ → 工具₂ …），不再固定堆在轮次最前
 */
export type TurnBlock =
  | { kind: "text"; content: string }
  | { kind: "thought"; content: string }
  | { kind: "card"; cardId: string };

/**
 * 轮次视图模型（console MessageTurn 泛化，S2）：多会话数据域的单一事实形态——
 * reducer 增量归约的目标、hooks 的操作对象、workbench-ui 组件的 props 输入。
 * console 侧以 `type MessageTurn = TurnView` 别名过渡（字段零漂移由随迁测试钉住）。
 */
export interface TurnView {
  id: string;
  role: "user" | "assistant";
  content: string;
  /** 附件回显（TASK-050）：当日会话图片带 dataUrl 显示真图；历史恢复只有元数据显示占位 */
  attachments?: Array<{ name: string; kind: "image" | "file"; size: number; dataUrl?: string }>;
  thought?: string;
  thoughtExpanded?: boolean;
  thoughtDuration?: number;
  isStreaming?: boolean;
  cards?: ActionCard[];
  /** 输出时序块（live 由 reducer 增量构建；历史按 contentOffset 重建）。缺省时视图回退 content+cards 两段式 */
  blocks?: TurnBlock[];
  checkpointId?: string;
  /** TASK-054：中止控制事件（aborted）到达时记录成因，视图渲染中止徽标而非假正文 */
  abortedReason?: string;
  /** TASK-054：最近一次事件的广播序号（seq 寻址，增量重连去重备用） */
  lastSeq?: number;
  /** 三泳道轨迹事件（对齐 dsh：运行中实时追加，历史由 turn.telemetry.events 恢复） */
  trajEvents?: TrajEvent[];
  /** 瞬态流式状态提示（如模型重试/降级），正文或工具事件到达时清除，不进历史正文 */
  statusNotice?: string;
  timestamp: number;
}

/**
 * 交互偏好设置（console useInteractionSettings 产品态类型上移，P1-S6 type-only）：
 * auto-collapse 判定只消费两个折叠开关；完整结构（含侧栏可见性开关）随类型上移，
 * console 侧 useInteractionSettings 反向 re-export（持久化/merge 逻辑仍留 console 产品态）。
 */
export interface InteractionSettings {
  autoCollapseThought: boolean;
  autoCollapseToolCards: boolean;
  showApprovals: boolean;
  /** 特使页签显隐（envoy-orchestration-p1-design.md §4；tab 仍需会话有派发记录） */
  showEnvoys: boolean;
  showFileTree: boolean;
  showUsage: boolean;
  showGit: boolean;
  showTerminal: boolean;
  /** 桌面通知镜像（Web Notifications API）：仅标签页后台时把审批/后台完成事件镜像为系统通知；默认关闭 */
  desktopNotifications: boolean;
}
