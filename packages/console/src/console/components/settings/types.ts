/**
 * 统一设置弹窗共享类型与描述表（TASK-017）
 * 纯数据模块（不依赖 Vue 运行时）：左导航与交互设置项均表驱动，
 * 后续新增设置页 / 配置项只需扩展描述条目，组件无需改动。
 */
import type { InteractionSettings } from "../../composables/useInteractionSettings";

/** 设置弹窗左导航 tab 标识；新增设置页时扩展此联合类型 + SETTINGS_TABS */
export type SettingsTab =
  | "models"
  | "modes"
  | "appearance"
  | "interaction"
  | "tools"
  | "skills"
  | "memory"
  | "mcp"
  | "execution"
  | "security"
  | "prompt"
  | "channel";

/** 左导航条目描述 */
export interface SettingsTabDescriptor {
  id: SettingsTab;
  /** i18n 键（console.settings.tabs.<id>.title），消费方经 t() 解析为文案 */
  title: string;
  /** i18n 键（console.settings.tabs.<id>.description），消费方经 t() 解析 */
  description: string;
}

/** 设置弹窗左导航描述表（顺序即渲染顺序；title/description 存 i18n 键，消费方 t() 解析——非 setup 模块不持有实例） */
export const SETTINGS_TABS: SettingsTabDescriptor[] = [
  { id: "models", title: "console.settings.tabs.models.title", description: "console.settings.tabs.models.description" },
  { id: "modes", title: "console.settings.tabs.modes.title", description: "console.settings.tabs.modes.description" },
  { id: "appearance", title: "console.settings.tabs.appearance.title", description: "console.settings.tabs.appearance.description" },
  { id: "interaction", title: "console.settings.tabs.interaction.title", description: "console.settings.tabs.interaction.description" },
  { id: "tools", title: "console.settings.tabs.tools.title", description: "console.settings.tabs.tools.description" },
  { id: "skills", title: "console.settings.tabs.skills.title", description: "console.settings.tabs.skills.description" },
  { id: "memory", title: "console.settings.tabs.memory.title", description: "console.settings.tabs.memory.description" },
  { id: "mcp", title: "console.settings.tabs.mcp.title", description: "console.settings.tabs.mcp.description" },
  { id: "execution", title: "console.settings.tabs.execution.title", description: "console.settings.tabs.execution.description" },
  { id: "security", title: "console.settings.tabs.security.title", description: "console.settings.tabs.security.description" },
  { id: "prompt", title: "console.settings.tabs.prompt.title", description: "console.settings.tabs.prompt.description" },
  { id: "channel", title: "console.settings.tabs.channel.title", description: "console.settings.tabs.channel.description" },
];

/** 交互设置项描述条目：一行式 toggle（标题 + 一句话说明 + switch） */
export interface InteractionSettingItem {
  /** 对应 InteractionSettings 的字段 key */
  key: keyof InteractionSettings;
  /** i18n 键，消费方经 t() 解析为文案 */
  title: string;
  /** i18n 键，消费方经 t() 解析 */
  description: string;
}

/** 交互设置项描述表（v1：TASK-015 的两个自动折叠开关；均开启时收进「已完成」摘要条；title/description 存 i18n 键） */
export const INTERACTION_SETTING_ITEMS: InteractionSettingItem[] = [
  {
    key: "autoCollapseThought",
    title: "console.settings.interaction.autoCollapseThought.title",
    description: "console.settings.interaction.autoCollapseThought.description",
  },
  {
    key: "autoCollapseToolCards",
    title: "console.settings.interaction.autoCollapseToolCards.title",
    description: "console.settings.interaction.autoCollapseToolCards.description",
  },
  {
    key: "showApprovals",
    title: "console.settings.interaction.showApprovals.title",
    description: "console.settings.interaction.showApprovals.description",
  },
  {
    key: "showEnvoys",
    title: "console.settings.interaction.showEnvoys.title",
    description: "console.settings.interaction.showEnvoys.description",
  },
  {
    key: "showFileTree",
    title: "console.settings.interaction.showFileTree.title",
    description: "console.settings.interaction.showFileTree.description",
  },
  {
    key: "showUsage",
    title: "console.settings.interaction.showUsage.title",
    description: "console.settings.interaction.showUsage.description",
  },
  {
    key: "showGit",
    title: "console.settings.interaction.showGit.title",
    description: "console.settings.interaction.showGit.description",
  },
  {
    key: "showTerminal",
    title: "console.settings.interaction.showTerminal.title",
    description: "console.settings.interaction.showTerminal.description",
  },
  {
    key: "desktopNotifications",
    title: "console.settings.interaction.desktopNotifications.title",
    description: "console.settings.interaction.desktopNotifications.description",
  },
];

/* ==========================================================================
   工具页（TASK-020）：与服务端 HarnessTool.riskLevel 同源的展示描述表
   ========================================================================== */

/** 工具风险等级（与 packages/server core/types.ts ToolRiskLevel 保持一致） */
export type ToolRiskLevel = "high" | "medium" | "low";

/** 风险徽标展示元数据：徽标文案与样式修饰类 */
export interface ToolRiskMeta {
  label: string;
  /** 附加在 .va-settings__tool-badge 上的修饰类（console.css） */
  className: string;
}

/** 风险等级 → 徽标描述表（label 存 i18n 键，消费方 t() 解析；未知等级回退 medium 行由消费方兜底） */
export const TOOL_RISK_META: Record<ToolRiskLevel, ToolRiskMeta> = {
  high: { label: "console.settings.risk.high", className: "va-settings__tool-badge--high" },
  medium: { label: "console.settings.risk.medium", className: "va-settings__tool-badge--medium" },
  low: { label: "console.settings.risk.low", className: "va-settings__tool-badge--low" },
};

/** 徽标描述表兜底取值：服务端未知/新增等级时按中风险展示 */
export function toolRiskMetaOf(level: string): ToolRiskMeta {
  return TOOL_RISK_META[level as ToolRiskLevel] ?? TOOL_RISK_META.medium;
}
