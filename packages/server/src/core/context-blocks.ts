import {
  ARCHIVE_STUB_PREFIX,
  CONTEXT_PRESSURE_PREFIX,
  IMAGE_PLACEHOLDER,
  SLASH_SKILL_INJECTION_PREFIX,
  contentAsText,
  matchTurnAnchor,
  splitTurnBlocks,
  type ChatMessage,
} from "./context-compactor.js";

/**
 * 轮次块划分与描述（上下文审视面 TASK-116）。
 *
 * **唯一事实源**：模型自管上下文的 `context_status`（`LiveContextHandle.listBlocks`）与
 *  REST 审视端点的「历史」分组共用本模块。两处若分叉，用户看到的块与模型看到的块
 *  对不上号，`context_archive` 的 startBlock/endBlock 下标校验也会错位。
 *
 * 纯函数：不持有 messages 引用，不缓存——调用方每次传入当前快照。
 */

/** 轮次块：一条 user 消息起到下一条 user 之前（含其间 assistant/tool_calls/tool），与 manualCompact 同口径 */
export interface ContextBlockInfo {
  /** 块编号（0 起，暴露给模型选段） */
  index: number;
  /** 起始消息下标（含，原始 messages 数组下标，供 archive 投影 splice 用） */
  startMsgIndex: number;
  /** 结束消息下标（含） */
  endMsgIndex: number;
  /** 形态摘要，如 "user→assistant+tool×3" */
  roles: string;
  tokens: number;
  /** 块首 user 消息前 80 字符预览 */
  preview: string;
  /**
   * 是否可被 archive 归档：块首 user 须能锚定到 session.turns 的某轮 prompt
   * （matchTurnAnchor 命中），且不是既有归档 stub。session 未提供 turns 时
   * （轻量构造）回落「非斜杠注入即视为可锚定」的保守启发式。
   */
  anchorable: boolean;
  /** 锚定到的 turn 下标（未锚定 -1） */
  turnIndex: number;
}

/** 块形态摘要：统计块内 assistant 的 tool_calls 数与 tool 响应数 */
function describeRoles(block: ChatMessage[]): string {
  const first = block[0]?.role ?? "?";
  let calls = 0;
  let toolResults = 0;
  let assistants = 0;
  for (const m of block) {
    if (m.role === "assistant") {
      assistants += 1;
      calls += m.tool_calls?.length ?? 0;
    } else if (m.role === "tool") {
      toolResults += 1;
    }
  }
  const suffix =
    assistants > 0
      ? `assistant×${assistants}${calls > 0 ? `+tool×${toolResults}` : ""}`
      : "";
  return suffix ? `${first}→${suffix}` : first;
}

/** 块首预览：首个非空正文的前 80 字符（图片块以占位符参与） */
function blockPreview(block: ChatMessage[]): string {
  for (const m of block) {
    const text = contentAsText(m).replace(/\s+/g, " ").trim();
    if (text) return text.length > 80 ? `${text.slice(0, 80)}…` : text;
  }
  return IMAGE_PLACEHOLDER;
}

/** 块首是否为既有归档 stub（同一轮内 V1 连续扩展的判据） */
function isStubBlockStart(msg: ChatMessage): boolean {
  return msg.role === "user" && typeof msg.content === "string" && msg.content.startsWith(ARCHIVE_STUB_PREFIX);
}

export interface ListTurnBlocksOptions {
  /**
   * 会话轮次 prompt 列表（锚定用）。缺省 = 轻量构造：
   * 非斜杠注入 / 非压力提示 / 非 stub 的 user 块一律视为可锚定。
   */
  turnPrompts?: string[];
  /** token 估算（注入 compactor.estimateTokens，避免本模块依赖分词器实例） */
  estimateTokens: (messages: ChatMessage[]) => number;
}

/**
 * 划分轮次块并逐块描述。
 *
 * `tokens` 扣掉 2：`estimateTokens` 含「对话首尾定界」的固定 +2，逐块求和会把
 * 这一段重复计入；审视面的分段合计与全局占用才对得上（历史实现即此口径，勿改）。
 */
export function listTurnBlocks(
  messages: ChatMessage[],
  options: ListTurnBlocksOptions
): ContextBlockInfo[] {
  const turnPrompts = options.turnPrompts ?? [];
  const blocks = splitTurnBlocks(messages, { annotationAware: true });
  return blocks.map((b, index) => {
    const first = b.messages[0];
    const stub = isStubBlockStart(first);
    let turnIndex = matchTurnAnchor(first.content, turnPrompts);
    if (turnIndex < 0 && turnPrompts.length === 0) {
      const text = typeof first.content === "string" ? first.content : contentAsText(first);
      const slashInjected = text.startsWith(SLASH_SKILL_INJECTION_PREFIX);
      const warned = text.startsWith(CONTEXT_PRESSURE_PREFIX);
      turnIndex = !slashInjected && !warned && !stub && first.role === "user" ? 0 : -1;
    }
    return {
      index,
      startMsgIndex: b.startMsgIndex,
      endMsgIndex: b.endMsgIndex,
      roles: describeRoles(b.messages),
      tokens: options.estimateTokens(b.messages) - 2,
      preview: blockPreview(b.messages),
      anchorable: !stub && turnIndex >= 0,
      turnIndex,
    };
  });
}
