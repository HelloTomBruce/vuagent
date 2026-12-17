/**
 * Console 领域模型与静态配置
 * 流事件契约统一来自 @vuagent/protocol（TASK-002），此处 re-export 供 console 模块便捷引用。
 */
/**
 * 契约类型已上移 @vuagent/stream-domain（P1-S2 / console-capability-packages-p1-design.md §1.1）：
 * console 以别名桥接保持全部既有 import 路径不变（字段零漂移由随迁测试钉住）。
 * 产品态静态配置（模型兜底列表/权限档/供应商预设）留本文件。
 */
import {
  PROVIDER_PRESETS as PROVIDER_PRESETS_FROM_PROTOCOL,
  type ModelCapabilities,
  type ProviderCategory,
  type ProviderProtocol,
} from "@vuagent/protocol";
import { defaultConsoleCopy, type VaCopyFn } from "./locale";
import type {
  WorkspaceItem,
  SessionItem,
  ModelProfileItem,
  ProviderItem,
  ActionCard,
  TurnBlock,
  TurnView,
  PlanStep,
  TrajEvent,
  HarnessStreamEvent,
  InputModality,
} from "@vuagent/stream-domain";

export type {
  WorkspaceItem,
  SessionItem,
  ModelProfileItem,
  ProviderItem,
  ActionCard,
  TurnBlock,
  PlanStep,
  TrajEvent,
  HarnessStreamEvent,
  InputModality,
  ModelCapabilities,
};
/** console 历史名（P1-S2 别名桥接）：字段零漂移由随迁测试钉住 */
export type MessageTurn = TurnView;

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
  category: ProviderCategory;
  note?: string;
  docsUrl?: string;
}

export interface ProviderOption {
  value: string;
  label: string;
  group?: string;
  description?: string;
}

/**
 * 供应商下拉与「新建模型预填」全部由 `@vuagent/protocol` 的预设表派生（0.7.2）。
 *
 * 此前这里是**第三份**供应商知识（服务端 provider-defaults 一份、此处两份），
 * 三处漂移的后果是「下拉里没有某家供应商」或「选了它预填到错的端点」。
 * 现在新增供应商只改 protocol/providers.ts 一处，这里自动跟上。
 */
/** 新建模型配置时按 provider 预填（按协议表家族聚簇顺序） */
export const PROVIDER_PRESETS: Record<string, ProviderPreset> = Object.fromEntries(
  PROVIDER_PRESETS_FROM_PROTOCOL.map((p) => [
    p.id,
    {
      name: p.label,
      model: p.suggestedModel ?? "custom-model",
      baseUrl: p.baseUrl,
      contextWindow: p.contextWindow ?? 32000,
      category: p.category,
      ...(p.note ? { note: p.note } : {}),
      ...(p.docsUrl ? { docsUrl: p.docsUrl } : {}),
    },
  ]),
);

/** 供应商分组 → i18n 文案键（分组顺序与 protocol 的 PROVIDER_CATEGORY_ORDER 一致） */
export const PROVIDER_CATEGORY_LABEL_KEYS: Record<ProviderCategory, string> = {
  domestic: "console.modelProfiles.categoryDomestic",
  global: "console.modelProfiles.categoryGlobal",
  gateway: "console.modelProfiles.categoryGateway",
  local: "console.modelProfiles.categoryLocal",
  custom: "console.modelProfiles.categoryCustom",
};

const PROTOCOL_TAGS: Record<ProviderProtocol, string> = {
  openai: "OpenAI",
  anthropic: "Anthropic",
  azure: "Azure",
  gemini: "Gemini",
  native: "Native",
};

/**
 * 供应商下拉选项（value 必须都是 PROVIDER_PRESETS 的键）：
 * 按 protocol 预设表的 category + 厂商家族顺序渲染 VaSelect 分组标题，
 * 辅助描述展示「预填模型 · 协议」，一眼区分同家族的按量 / 订阅 / Anthropic 变体。
 */
export function localizedProviderOptions(t: VaCopyFn = defaultConsoleCopy): ProviderOption[] {
  return PROVIDER_PRESETS_FROM_PROTOCOL.map((p) => ({
    value: p.id,
    label: p.label,
    group: t(PROVIDER_CATEGORY_LABEL_KEYS[p.category]),
    description: `${p.suggestedModel ?? "custom-model"} · ${PROTOCOL_TAGS[p.protocol]}`,
  }));
}

/** 兼容导出：默认中文静态选项 */
export const PROVIDER_OPTIONS: ProviderOption[] = localizedProviderOptions();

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
