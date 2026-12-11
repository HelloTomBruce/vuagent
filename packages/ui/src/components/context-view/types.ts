/** VaContextView 的类型定义：上下文审视面（水位带 + 分区清单 + 详情，对齐 dsh 形态） */

import type { ContextPart } from "../context-window/types";

/**
 * 行状态徽标（三族）：
 * - 来源：builtin 内置 / workspace 工作区 / session 会话 / user 用户全局
 * - 形态：deferred 延迟未下发 / mcp 外部工具
 * - 生命周期：archived 已归档 / compacted 已压缩 / image 图片 / disabled 已关闭
 */
export type ContextItemFlag =
  | "builtin"
  | "workspace"
  | "session"
  | "user"
  | "deferred"
  | "mcp"
  | "archived"
  | "compacted"
  | "image"
  | "disabled";

export interface ContextItem {
  /** 稳定 id：system:<blockId> / tool:<name> / history:<index> / extras:<kind>:<n> */
  id: string;
  label: string;
  /** 分段归属（决定行内色标）：系统提示 / 工具 / 历史 / 文件（附件、图片） */
  kind: "system" | "file" | "history" | "tools";
  tokens: number;
  /** 一行摘要（块首行 / 轮次形态 / 归档摘要） */
  preview?: string;
  flags?: ContextItemFlag[];
  /** 是否计入合计（false = 指路信息：未下发 / 已折叠 / 仅库存） */
  counted?: boolean;
  /** 已关闭的提示词块 */
  enabled?: boolean;
  /** 轮次块锚定到的轮次下标（-1 = 未锚定） */
  turnIndex?: number;
}

export interface ContextGroup {
  id: "system" | "tools" | "history" | "extras";
  label: string;
  /** Σ counted 行 */
  tokens: number;
  items: ContextItem[];
}

/**
 * 水位带数据：一组「同一口径」的窗口读数。
 * 单独成对象是因为它整体来自 SSE usage 事件或服务端快照——两个来源二选一，
 * 不允许半新半旧（半新半旧的水位条会让人误判「还剩多少可用」）。
 */
export interface ContextMeter {
  /** 分段（与 VaContextWindow 同形；VaContextView 直接透传） */
  parts: ContextPart[];
  /** 模型上下文窗口容量 */
  capacity: number;
  /** 当前占用（缺省 = Σ parts） */
  used?: number;
  /** 有效预算（capacity × 预算比例）；缺省时不显示「预算 %」 */
  budget?: number;
  /** 剩余 token（缺省 = budget − used） */
  remaining?: number;
  /**
   * 主数字的口径：服务端最近一轮上报（reported）/ 按快照估算（estimate）。
   * 头部据此标注——这两个数在长会话里会差几个百分点，不说明就会让人怀疑其中一边。
   */
  usedSource?: "reported" | "estimate";
}

/** 清单数据：一批「同一快照」的分组与总量 */
export interface ContextInventory {
  groups: ContextGroup[];
  /** 载荷超阈值（列表预览已截断，详情需按 id 另拉） */
  truncated?: boolean;
  /**
   * 系统提示口径漂移：清单按当前配置组装，快照里的 system 消息是当时注入的。
   * 显著不一致时头部如实标注（技能装/卸、指令改动、版本升级都会造成）。
   */
  systemDrift?: { snapshotTokens: number; assembledTokens: number; diverged: boolean } | null;
}

/** 主从选中态：选中谁 + 谁 !的正文（正文由宿主按需拉取后回填） */
export interface ContextSelection {
  selectedId?: string | null;
  detail?: ContextDetail | null;
  detailLoading?: boolean;
}

/** 选中项正文（父层按需拉取后回填；组件自己不发起请求） */
export interface ContextDetail {
  id: string;
  /** 正文（系统提示原文 / 工具 schema JSON / 轮次消息文本） */
  text: string;
  /** 被上层截断（正文超过上限） */
  truncated?: boolean;
  tokens?: number;
  /** 工具项：是否已下发 schema */
  sent?: boolean;
  /** 工具项：描述 */
  description?: string;
  /** 轮次项：形态摘要（user→assistant×2） */
  roles?: string;
  /** 提示词块：是否已注入 */
  enabled?: boolean;
}

export interface ContextViewProps {
  meter: ContextMeter;
  inventory: ContextInventory;
  selection?: ContextSelection;
  /** 执行中：头部水位脉冲 + 「采样自第 N 步」 */
  running?: boolean;
  /** 压缩中：透传给水位带的历史格子收缩动画 */
  compacting?: boolean;
  loading?: boolean;
  /** 空态成因：无历史快照 / 未选会话 */
  emptyReason?: "no_history" | "no_session";
  /** 采样所在步（执行中快照落后于 in-flight 的如实标注） */
  samplingStep?: number | null;
  /**
   * 读取失败原因。**必须优先于空态渲染**：否则 404/403/500 会显示成
   * 「还没有可重建的上下文快照」——把失败伪装成「本来就没有」，是最坏的假阴性。
   */
  error?: string | null;
}

export interface ContextViewEvents {
  /** 选中变化（null = 清空） */
  select: [id: string | null];
  /** 压缩对话（透传给水位带按钮） */
  compact: [];
  /** 复制完整系统提示（父层调 /context/system-prompt 取全文） */
  copySystemPrompt: [];
  /** 复制单项正文 */
  copyItem: [id: string];
  /** 导出快照 JSON */
  export: [];
  /** 在轨迹中定位轮次 */
  locateTurn: [turnIndex: number];
  /** 读取失败后重试（父层重拉快照） */
  retry: [];
}

/** 徽标文案（渲染层唯一事实源，避免各处各写一份中文） */
export const CONTEXT_FLAG_LABEL: Record<ContextItemFlag, string> = {
  builtin: "内置", // va-i18n-allow: 公开导出兼容值；运行时渲染已走 locale t()，此常量仅作 API 兼容保留
  workspace: "工作区", // va-i18n-allow: 公开导出兼容值；运行时渲染已走 locale t()，此常量仅作 API 兼容保留
  session: "会话", // va-i18n-allow: 公开导出兼容值；运行时渲染已走 locale t()，此常量仅作 API 兼容保留
  user: "用户", // va-i18n-allow: 公开导出兼容值；运行时渲染已走 locale t()，此常量仅作 API 兼容保留
  deferred: "延迟", // va-i18n-allow: 公开导出兼容值；运行时渲染已走 locale t()，此常量仅作 API 兼容保留
  mcp: "MCP",
  archived: "已归档", // va-i18n-allow: 公开导出兼容值；运行时渲染已走 locale t()，此常量仅作 API 兼容保留
  compacted: "已压缩", // va-i18n-allow: 公开导出兼容值；运行时渲染已走 locale t()，此常量仅作 API 兼容保留
  image: "图片", // va-i18n-allow: 公开导出兼容值；运行时渲染已走 locale t()，此常量仅作 API 兼容保留
  disabled: "已关闭", // va-i18n-allow: 公开导出兼容值；运行时渲染已走 locale t()，此常量仅作 API 兼容保留
};
