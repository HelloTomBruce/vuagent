import {
  ARCHIVE_STUB_PREFIX,
  COMPACT_SUMMARY_MARKER,
  IMAGE_TOKEN_ESTIMATE,
  contentAsText,
  type ChatMessage,
  type ContextCompactor,
  type ContextPartEstimate,
} from "./context-compactor.js";
import { listTurnBlocks } from "./context-blocks.js";
import type { ContextArchiveEntity } from "../storage/interfaces.js";
import type { PromptBlock } from "./system-prompt.js";

/**
 * 上下文审视面 · 快照组装（TASK-116，设计见 docs/design/console-context-inspector.md）
 *
 * 本模块**纯函数**：不做 IO、不读仓库、不碰 in-flight 数组——输入全是调用方已解析好的
 * 事实（最近 checkpoint 快照 / 系统提示块 / 工具曝光度 / 归档库存），输出直接可渲染。
 * 这样端点、测试与将来的 CLI 都复用同一份组装口径。
 *
 * 口径约定（前端据此渲染，别在视图层二次加工）：
 * - `parts` 是**协议分段**（system/history/tools，与 SSE usage.parts 同形），水位带用它；
 * - `groups` 是**清单**（系统提示块 / 工具 / 历史轮次 / 其他），明细行用它；
 *   两组数字刻意不同口径：`parts.system` 含工具 schema tokens，`groups.system` 只算提示词正文；
 * - `counted=false` 的行是**指路信息**（未下发的延迟工具、归档库存、图片占位），
 *   不计入任何合计——宁可少算，也不让用户以为窗口里有它占的位置。
 */

/** 行状态徽标（来源 / 形态 / 生命周期三族，前端按族着色） */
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
  kind: "system" | "file" | "history" | "tools";
  tokens: number;
  /** 行内一行摘要（块首行 / 轮次形态 / 归档摘要） */
  preview?: string;
  flags?: ContextItemFlag[];
  /** 是否计入合计（false = 指路信息：未下发/已折叠/仅库存） */
  counted?: boolean;
  /** 是否已禁用（配置显式关闭的提示词块） */
  enabled?: boolean;
  /** 轮次块专用：锚定到的轮次下标（-1 = 未锚定） */
  turnIndex?: number;
}

export interface ContextGroup {
  id: "system" | "tools" | "history" | "extras";
  label: string;
  /** Σ counted 行的 tokens */
  tokens: number;
  items: ContextItem[];
}

export interface SessionContextSnapshot {
  sessionId: string;
  sampledAt: number;
  /** 采样自哪一步 checkpoint（null = 无快照/无历史） */
  samplingStep: number | null;
  running: boolean;
  capacity: number;
  budget: number;
  used: number;
  remaining: number;
  /** used 口径：reported = 服务端最近一轮上报；estimate = 按快照重算 */
  usedSource: "reported" | "estimate";
  /** 最近一轮上报的窗口占用（telemetry.contextTokens），用于与估算对账 */
  lastReportedContextTokens?: number;
  parts: ContextPartEstimate[];
  groups: ContextGroup[];
  /**
   * 系统提示口径漂移：清单里的系统提示块按**当前配置**组装，而快照里的 system 消息是
   * **当时那一刻**注入的。两者不一致（技能装/卸、指令改动、版本升级）时如实报出，
   * 不让用户对着「块合计 ≠ 分段 system」困惑或误以为其中一边在撒谎。
   */
  systemDrift?: {
    /** 快照里 system 消息的 token（当时实际注入） */
    snapshotTokens: number;
    /** 清单各块合计（当前配置） */
    assembledTokens: number;
    /** 差异是否显著（>10% 且差值 >64 token） */
    diverged: boolean;
  };
  /** 载荷超阈值（预览已截断，详情需按 id 另拉） */
  truncated?: boolean;
  /** 无历史可重建（老会话无快照） */
  reason?: "no_history";
}

/** 单个工具在「本次下发」里的 token 成本（schema 序列化后计） */
export interface ToolTokenItem {
  name: string;
  tokens: number;
}

export interface BuildSessionContextInput {
  sessionId: string;
  /** 最近 checkpoint 快照消息；null = 无历史（原因由 reason 表达） */
  messages: ChatMessage[] | null;
  samplingStep: number | null;
  running: boolean;
  capacity: number;
  budget: number;
  lastReportedContextTokens?: number;
  /** 已按当前配置组装好的系统提示块（含未注入块，供解释「为什么不在窗口里」） */
  promptBlocks: PromptBlock[];
  /** 本次会下发 schema 的工具（逐个带 token 成本） */
  sentTools: ToolTokenItem[];
  /** 工具定义总开销（并入 parts.system，与 usage.parts 口径一致） */
  toolDefinitionTokens: number;
  /** 延迟候选中未激活的（只进目录，不发 schema） */
  deferredTools: ToolTokenItem[];
  /** 会话轮次 prompt（块锚定用） */
  turnPrompts: string[];
  archives: ContextArchiveEntity[];
  /** 已折叠为摘要的轮次数（session.compaction） */
  compactedTurnCount?: number;
  compactor: Pick<ContextCompactor, "countTextTokens" | "estimateTokens" | "estimateParts">;
  now?: number;
}

/** 单条预览上限：列表只给一行摘要，全文走详情端点 */
const PREVIEW_MAX = 160;
/** 快照载荷上限（JSON 字符数）：超了只截预览，不砍行——行是清单的骨架 */
const SNAPSHOT_PAYLOAD_MAX = 256 * 1024;

const clip = (text: string, max = PREVIEW_MAX): string => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
};

const blockFlagOf = (source: PromptBlock["source"]): ContextItemFlag =>
  source === "workspace" || source === "session" || source === "user" ? source : "builtin";

/** 系统提示块 → 清单行（未注入块也保留，用 enabled=false + 原因解释） */
function systemItems(blocks: PromptBlock[], countTokens: (t: string) => number): ContextItem[] {
  return blocks.map((b) => {
    const injected = b.text.length > 0;
    const reason =
      b.omittedReason === "config-off" ? "配置已关闭，本轮未注入" : "本轮未使用（依赖为空）";
    return {
      id: `system:${b.id}`,
      label: b.label,
      kind: "system" as const,
      tokens: injected ? countTokens(b.text) : 0,
      preview: injected ? clip(b.text) : reason,
      flags: [blockFlagOf(b.source)],
      counted: injected,
      enabled: injected,
    };
  });
}

/** 工具清单行：已下发（计 tokens）与延迟未激活（不计）分开，避免「看着占了地方其实没发」 */
function toolItems(
  sent: ToolTokenItem[],
  deferred: ToolTokenItem[]
): ContextItem[] {
  const items: ContextItem[] = sent.map((t) => ({
    id: `tool:${t.name}`,
    label: t.name,
    kind: "tools" as const,
    tokens: t.tokens,
    preview: "schema 已下发",
    flags: [t.name.startsWith("mcp__") ? "mcp" : "builtin"] as ContextItemFlag[],
    counted: true,
  }));
  for (const t of deferred) {
    items.push({
      id: `tool:${t.name}`,
      label: t.name,
      kind: "tools",
      tokens: t.tokens,
      preview: "仅目录可见 · 激活后才下发 schema",
      flags: ["deferred"],
      counted: false,
    });
  }
  return items;
}

/** 历史轮次行：block 口径与模型自管上下文的 context_status 完全同源 */
function historyItems(
  messages: ChatMessage[],
  turnPrompts: string[],
  estimateTokens: (messages: ChatMessage[]) => number
): ContextItem[] {
  const blocks = listTurnBlocks(messages, { turnPrompts, estimateTokens });
  // 同一轮可能产生多个块（斜杠注入块 + 提问块等），仅写「第 N 轮」会出现同名行
  // 无法区分——同名时补块编号，保证每一行都能被指认
  const perTurn = new Map<number, number>();
  for (const b of blocks) {
    if (b.turnIndex >= 0) perTurn.set(b.turnIndex, (perTurn.get(b.turnIndex) ?? 0) + 1);
  }
  return blocks.map((b) => {
    const first = messages[b.startMsgIndex];
    const text = typeof first?.content === "string" ? first.content : contentAsText(first ?? {});
    const archived = text.startsWith(ARCHIVE_STUB_PREFIX);
    const compacted = text.startsWith(COMPACT_SUMMARY_MARKER);
    const flags: ContextItemFlag[] = [];
    if (archived) flags.push("archived");
    if (compacted) flags.push("compacted");
    const duplicated = b.turnIndex >= 0 && (perTurn.get(b.turnIndex) ?? 0) > 1;
    const label =
      b.turnIndex >= 0
        ? `第 ${b.turnIndex + 1} 轮${duplicated ? ` · 块 ${b.index}` : ""}`
        : `块 ${b.index}`;
    return {
      id: `history:${b.index}`,
      label,
      kind: "history" as const,
      tokens: b.tokens,
      preview: `${b.roles} · ${b.preview}`,
      ...(flags.length > 0 ? { flags } : {}),
      counted: true,
      turnIndex: b.turnIndex,
    };
  });
}

/** 指路信息行：图片占位 / 归档库存 / 压缩摘要（都已在轮次块里计过，不重复计入合计） */
function extraItems(
  messages: ChatMessage[],
  archives: ContextArchiveEntity[],
  compactedTurnCount: number
): ContextItem[] {
  const items: ContextItem[] = [];
  let imageIndex = 0;
  for (const m of messages) {
    if (!Array.isArray(m.content)) continue;
    for (const part of m.content) {
      if (part.type !== "image_url") continue;
      imageIndex += 1;
      items.push({
        id: `extras:image:${imageIndex}`,
        label: `图片 #${imageIndex}`,
        kind: "file",
        tokens: IMAGE_TOKEN_ESTIMATE,
        preview: "已计入所属轮次块（估值）",
        flags: ["image"],
        counted: false,
      });
    }
  }
  if (compactedTurnCount > 0) {
    items.push({
      id: "extras:compaction",
      label: "压缩摘要",
      kind: "history",
      tokens: 0,
      preview: `前 ${compactedTurnCount} 轮已折叠为摘要，原文不入窗口`,
      flags: ["compacted"],
      counted: false,
    });
  }
  for (const a of archives) {
    items.push({
      id: `extras:archive:${a.id}`,
      label: `归档 · ${a.tags[0] ?? a.id}`,
      kind: "history",
      tokens: a.beforeTokens - a.afterTokens,
      preview: clip(a.summary),
      flags: ["archived"],
      counted: false,
    });
  }
  return items;
}

const sumCounted = (items: ContextItem[]): number =>
  items.reduce((acc, it) => acc + (it.counted ? it.tokens : 0), 0);

/**
 * 组装快照。调用方负责解析「当前配置下的系统提示块 / 工具曝光度 / 最近快照」，
 * 本函数只做计量与分组，保证同一输入必得同一输出（便于测试与前端缓存）。
 */
export function buildSessionContextSnapshot(input: BuildSessionContextInput): SessionContextSnapshot {
  const messages = input.messages;
  const policy: SessionContextSnapshot = {
    sessionId: input.sessionId,
    sampledAt: input.now ?? Date.now(),
    samplingStep: input.samplingStep,
    running: input.running,
    capacity: input.capacity,
    budget: input.budget,
    used: 0,
    remaining: input.budget,
    usedSource: "estimate",
    ...(input.lastReportedContextTokens !== undefined
      ? { lastReportedContextTokens: input.lastReportedContextTokens }
      : {}),
    parts: [],
    groups: [],
  };

  if (!messages) {
    return { ...policy, groups: [], parts: [], reason: "no_history" };
  }

  const countText = (text: string) => input.compactor.countTextTokens(text);
  const estimateTokens = (msgs: ChatMessage[]) => input.compactor.estimateTokens(msgs);

  const systemGroup: ContextGroup = {
    id: "system",
    label: "系统提示",
    tokens: 0,
    items: systemItems(input.promptBlocks, countText),
  };
  systemGroup.tokens = sumCounted(systemGroup.items);

  const toolGroup: ContextGroup = {
    id: "tools",
    label: "工具定义",
    tokens: 0,
    items: toolItems(input.sentTools, input.deferredTools),
  };
  toolGroup.tokens = sumCounted(toolGroup.items);

  const historyGroup: ContextGroup = {
    id: "history",
    label: "历史轮次",
    tokens: 0,
    items: historyItems(messages, input.turnPrompts, estimateTokens),
  };
  historyGroup.tokens = sumCounted(historyGroup.items);

  const extrasGroup: ContextGroup = {
    id: "extras",
    label: "其他",
    tokens: 0,
    items: extraItems(messages, input.archives, input.compactedTurnCount ?? 0),
  };
  extrasGroup.tokens = sumCounted(extrasGroup.items);

  const systemMessages = messages.filter((m) => m.role === "system");
  const snapshotSystemTokens = systemMessages.length
    ? input.compactor.estimateTokens(systemMessages) - 2 // 去掉序列定界开销
    : 0;
  const assembledTokens = systemGroup.tokens;
  const delta = Math.abs(snapshotSystemTokens - assembledTokens);
  const systemDrift = {
    snapshotTokens: snapshotSystemTokens,
    assembledTokens,
    diverged: delta > 64 && delta / Math.max(snapshotSystemTokens, assembledTokens, 1) > 0.1,
  };

  const parts = input.compactor
    .estimateParts(messages, { toolDefinitionTokens: input.toolDefinitionTokens })
    .map((p) => ({ id: p.id, label: p.label, tokens: p.tokens, kind: p.kind }));

  const estimated = parts.reduce((acc, p) => acc + p.tokens, 0);
  const used = input.lastReportedContextTokens ?? estimated;

  const snapshot: SessionContextSnapshot = {
    ...policy,
    used,
    remaining: Math.max(0, input.budget - used),
    usedSource: input.lastReportedContextTokens === undefined ? "estimate" : "reported",
    parts,
    groups: [systemGroup, toolGroup, historyGroup, extrasGroup],
    ...(systemDrift.diverged ? { systemDrift } : {}),
  };

  if (JSON.stringify(snapshot).length > SNAPSHOT_PAYLOAD_MAX) snapshot.truncated = true;
  return snapshot;
}
