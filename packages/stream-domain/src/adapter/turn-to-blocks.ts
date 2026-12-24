/**
 * Console 领域模型（TurnView/TurnBlock/ActionCard）→ ui 消息流块模型
 * （ChatMessage/MessageBlock）渲染适配层（B2 迁移，设计文档 va-message-stream-extension-console-migration.md §2）。
 *
 * 纯函数：不做任何副作用；块 id 稳定性 = VaTurnRail 锚点（data-turn-id=轮 id）与
 * CardRenderer 局部折叠态（key=card.id）的前提。
 * 注意：component 块仅为承载与排序——componentName 取 `console/<type>` 占位名，
 * 渲染经 VaMessageStream 的 #component 插槽由 CardRenderer 全权接管（不查 ui registry）；
 * ActionCard 原引用随块 result 携带，CardRenderer 契约（:card + :turn-streaming）零变化。
 */
import type { ChatMessage } from "@vuagent/ui";
import type { ActionCard, TurnView, TurnBlock } from "../types";

/**
 * 展示块：优先 reducer 增量构建的 blocks；无块信息时回退「正文+卡片」两段式
 * （自 AssistantTurn#displayBlocks 平移，语义逐字节一致）。
 */
export function displayBlocksOf(turn: TurnView): TurnBlock[] {
  if (turn.blocks && turn.blocks.length) return turn.blocks;
  const blocks: TurnBlock[] = [];
  if (turn.content) blocks.push({ kind: "text", content: turn.content });
  for (const c of turn.cards || []) blocks.push({ kind: "card", cardId: c.id });
  return blocks;
}

export function turnToChatMessage(turn: TurnView): ChatMessage {
  // envoy auto-turn 事件通知 → 渲染为 assistant 侧通知而非用户气泡
  // 双保险：source=system 字段 + [系统： 前缀检测（source 字段可能未流经全链）
  const isSystemTurn =
    (turn as { source?: string }).source === "system" ||
    (turn.role === "user" && turn.content?.startsWith("[系统："));
  if (isSystemTurn) {
    return { id: turn.id, role: "assistant", content: turn.content, createdAt: turn.timestamp };
  }
  if (turn.role === "user") {
    return { id: turn.id, role: "user", content: turn.content, createdAt: turn.timestamp };
  }

  const cardById = new Map<string, ActionCard>((turn.cards ?? []).map((c) => [c.id, c]));
  const blocks: ChatMessage["blocks"] = [];

  // 首段思考（开场规划）仍在顶部思考框；工具调用后的思考段已在 blocks 内按序交错
  if (turn.thought) {
    blocks.push({ id: `${turn.id}:thought`, kind: "thought", content: turn.thought });
  }
  const displays = displayBlocksOf(turn);
  displays.forEach((b, index) => {
    if (b.kind === "text") {
      // 文本块 key 沿用旧实现的序号口径（`${kind}-${index}`）：流式重渲染行为对齐
      blocks.push({ id: `${turn.id}:text:${index}`, kind: "text", content: b.content });
      return;
    }
    if (b.kind === "thought") {
      blocks.push({ id: `${turn.id}:thought:${index}`, kind: "thought", content: b.content });
      return;
    }
    const card = cardById.get(b.cardId);
    if (!card) return;
    blocks.push({
      id: card.id,
      kind: "component",
      toolCallId: card.id,
      componentName: `console/${card.type}`,
      status: "done", // 呈现状态由 CardRenderer 读 card.data.status 全权接管
      args: {},
      result: card,
    });
  });

  return { id: turn.id, role: "assistant", createdAt: turn.timestamp, streaming: turn.isStreaming, blocks };
}

export function turnsToChatMessages(turns: TurnView[]): ChatMessage[] {
  return turns.map(turnToChatMessage);
}

/** 轮 id → 原始 TurnView（插槽内容经 message.id 反查领域对象：附件/折叠策略/中止成因） */
export function turnIndexById(turns: TurnView[]): Record<string, TurnView> {
  const map: Record<string, TurnView> = {};
  for (const t of turns) map[t.id] = t;
  return map;
}

/** 卡 id → 所属轮 id（#component 插槽内容反查领域轮：折叠策略共享/审批 actionId 归属） */
export function cardTurnIndex(turns: TurnView[]): Record<string, string> {
  const map: Record<string, string> = {};
  for (const t of turns) for (const c of t.cards ?? []) map[c.id] = t.id;
  return map;
}
