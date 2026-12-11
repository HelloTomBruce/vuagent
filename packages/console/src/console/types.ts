/**
 * Console 领域模型与静态配置
 * 流事件契约统一来自 @vuagent/protocol（TASK-002），此处 re-export 供 console 模块便捷引用。
 */
import { PROVIDER_PRESETS as PROVIDER_PRESETS_FROM_PROTOCOL, type HarnessStreamEvent, type InputModality, type ModelCapabilities } from "@vuagent/protocol";
import { defaultConsoleCopy, type VaCopyFn } from "./locale";
import type { PlanStep, TrajEvent } from "@vuagent/ui";

// 模型能力契约的唯一事实源在 @vuagent/protocol（与服务端共用，避免字段漂移）
export type { HarnessStreamEvent, PlanStep, TrajEvent, InputModality, ModelCapabilities };

export interface WorkspaceItem {
  id: string;
  name: string;
  rootPath: string;
  permission: "read-only" | "read-write" | "danger";
  createdAt: number;
  updatedAt: number;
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
  /** 已置顶（列表排序由前端负责：置顶会话浮到分组最前） */
  pinned?: boolean;
  isRunning?: boolean;
  turns?: any[];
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
 * 文本与卡片按真实输出顺序交错，卡片不再固定堆在正文末尾
 */
export type TurnBlock =
  | { kind: "text"; content: string }
  | { kind: "card"; cardId: string };

export interface MessageTurn {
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
  timestamp: number;
}

/* ==========================================================================
   静态配置
   ========================================================================== */

export interface ModelOption {
  id: string;
  label: string;
  meta: string;
  provider?: string;
  model?: string;
  /** 模型声明的上下文窗口大小，供 Context 仪表上限展示 */
  contextWindow?: number;
}

/** 模型配置为空时的兜底展示列表（与原 Console.vue 保持一致） */
export const AVAILABLE_MODELS: ModelOption[] = [
  { id: "deepseek-v3", label: "DeepSeek V3", meta: "deepseek-chat", provider: "DeepSeek", model: "deepseek-chat" },
  { id: "qwen-2.5-72b", label: "Qwen 2.5 72B", meta: "qwen-2.5-72b", provider: "通义千问", model: "qwen-2.5-72b-instruct" }, // va-i18n-allow: 公开导出兼容值；消费处经 FALLBACK_PROVIDER_LABEL_KEYS 翻译
  { id: "claude-3-7-sonnet", label: "Claude 3.7 Sonnet", meta: "claude-3-7-sonnet", provider: "Anthropic", model: "claude-3-7-sonnet-20250219" },
  { id: "ollama-local", label: "Ollama (Local)", meta: "llama3:8b", provider: "Ollama 本地", model: "llama3:8b" }, // va-i18n-allow: 公开导出兼容值；消费处经 FALLBACK_PROVIDER_LABEL_KEYS 翻译
];

/** 兜底列表里含中文展示名的 provider → 文案键（zh 值与原字面量逐字一致，见 batchLogic） */
const FALLBACK_PROVIDER_LABEL_KEYS: Record<string, string> = {
  "qwen-2.5-72b": "console.types.providerQwen",
  "ollama-local": "console.types.providerOllamaLocal",
};

/** 兜底模型列表（provider 展示名走文案目录；t 缺省 zh 兜底，向后兼容） */
export function localizedAvailableModels(t: VaCopyFn = defaultConsoleCopy): ModelOption[] {
  return AVAILABLE_MODELS.map((m) => {
    const key = FALLBACK_PROVIDER_LABEL_KEYS[m.id];
    return key ? { ...m, provider: t(key) } : m;
  });
}

export interface PermissionMode {
  id: string;
  label: string;
  desc: string;
}

export const PERMISSION_MODES: PermissionMode[] = [
  { id: "review", label: "严格审批 (Review)", desc: "写文件、命令执行等需人工确认" }, // va-i18n-allow: 公开导出兼容值；运行时经 localizedPermissionModes(t) 翻译
  { id: "auto", label: "自动执行 (Auto)", desc: "工具沙箱全自动运行" }, // va-i18n-allow: 公开导出兼容值；运行时经 localizedPermissionModes(t) 翻译
  { id: "readonly", label: "只读沙箱 (Read-Only)", desc: "禁止一切写入与执行操作" }, // va-i18n-allow: 公开导出兼容值；运行时经 localizedPermissionModes(t) 翻译
];

/** 权限档展示文案的键映射（id → label/desc 键；zh 值与原字面量逐字一致，见 batchLogic） */
const PERMISSION_MODE_COPY_KEYS: Record<string, { label: string; desc: string }> = {
  review: { label: "console.types.permissionReviewLabel", desc: "console.types.permissionReviewDesc" },
  auto: { label: "console.types.permissionAutoLabel", desc: "console.types.permissionAutoDesc" },
  readonly: { label: "console.types.permissionReadonlyLabel", desc: "console.types.permissionReadonlyDesc" },
};

/** 权限档展示列表（label/desc 走文案目录；t 缺省 zh 兜底，向后兼容） */
export function localizedPermissionModes(t: VaCopyFn = defaultConsoleCopy): PermissionMode[] {
  return PERMISSION_MODES.map((m) => {
    const keys = PERMISSION_MODE_COPY_KEYS[m.id];
    return keys ? { ...m, label: t(keys.label), desc: t(keys.desc) } : m;
  });
}

export interface ProviderPreset {
  name: string;
  model: string;
  baseUrl: string;
  contextWindow: number;
}

/**
 * 供应商下拉与「新建模型预填」全部由 `@vuagent/protocol` 的预设表派生（0.7.2）。
 *
 * 此前这里是**第三份**供应商知识（服务端 provider-defaults 一份、此处两份），
 * 三处漂移的后果是「下拉里没有某家供应商」或「选了它预填到错的端点」。
 * 现在新增供应商只改 protocol/providers.ts 一处，这里自动跟上。
 */
/** 新建模型配置时按 provider 预填（featured 优先，其余按预设表顺序） */
export const PROVIDER_PRESETS: Record<string, ProviderPreset> = Object.fromEntries(
  PROVIDER_PRESETS_FROM_PROTOCOL.map((p) => [
    p.id,
    {
      name: p.label,
      model: p.suggestedModel ?? "custom-model",
      baseUrl: p.baseUrl,
      contextWindow: p.contextWindow ?? 32000,
    },
  ]),
);

/**
 * 供应商下拉选项（value 必须都是 PROVIDER_PRESETS 的键）。featured 排前面，
 * 其余按预设表顺序追加——同一张表，不会再出现「清单里有、预填里没有」。
 */
export const PROVIDER_OPTIONS: Array<{ value: string; label: string }> = [
  ...PROVIDER_PRESETS_FROM_PROTOCOL.filter((p) => p.featured),
  ...PROVIDER_PRESETS_FROM_PROTOCOL.filter((p) => !p.featured),
].map((p) => ({ value: p.id, label: p.label }));

export const DEFAULT_MODEL_FORM: ModelProfileItem = {
  id: "",
  name: "",
  provider: "deepseek",
  model: "deepseek-chat",
  baseUrl: "https://api.deepseek.com/v1",
  apiKey: "",
  contextWindow: 128000,
  temperature: 0.2,
  isDefault: false,
};
