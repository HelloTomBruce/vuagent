/**
 * B2 迁移适配器单测（turn-to-blocks）：
 * TurnView → ui ChatMessage 块模型映射表逐格断言 + VaTurnRail 锚点契约（turn id 直通）。
 * 渲染端契约（VaMessageStream 原生 data-turn-id）由 packages/ui/tests/message-stream.slots.test.ts 钉死。
 */
import { describe, expect, it } from "vitest";
import {
  displayBlocksOf,
  turnToChatMessage,
  turnIndexById,
  cardTurnIndex,
  turnsToChatMessages,
} from "../src/adapter/turn-to-blocks";
import type { ActionCard, TurnView } from "../src/types";

const textCard: ActionCard = {
  id: "card-1",
  type: "toolcall",
  data: { status: "done", toolName: "ops_inspect_cluster" },
} as unknown as ActionCard;

describe("displayBlocksOf（回退两段式）", () => {
  it("reducer blocks 在场 → 原样透传", () => {
    const turn: TurnView = {
      id: "t1", role: "assistant", content: "", timestamp: 1,
      blocks: [{ kind: "text" as const, content: "a" }, { kind: "card" as const, cardId: "card-1" }],
    };
    expect(displayBlocksOf(turn)).toEqual(turn.blocks);
  });

  it("无块信息 → content + 卡片两段式（旧语义逐字节一致）", () => {
    const turn: TurnView = {
      id: "t2", role: "assistant", content: "正文", timestamp: 1,
      cards: [textCard],
    };
    expect(displayBlocksOf(turn)).toEqual([
      { kind: "text", content: "正文" },
      { kind: "card", cardId: "card-1" },
    ]);
  });
});

describe("turnToChatMessage", () => {
  it("用户轮：content 直通 + turn id 保留（VaTurnRail data-turn-id 锚点契约）", () => {
    const msg = turnToChatMessage({ id: "turn-user", role: "user", content: "提问", timestamp: 5 });
    expect(msg).toEqual({ id: "turn-user", role: "user", content: "提问", createdAt: 5 });
  });

  it("助手轮：thought 块先行 + 文本/卡片交错时序 + ActionCard 原引用随块携带", () => {
    const turn: TurnView = {
      id: "turn-a",
      role: "assistant",
      content: "结论正文",
      timestamp: 2,
      thought: "先巡检再下结论",
      cards: [textCard],
      blocks: [
        { kind: "card", cardId: "card-1" },
        { kind: "text", content: "结论正文" },
      ],
    };
    const msg = turnToChatMessage(turn);
    expect(msg.id).toBe("turn-a"); // 锚点契约：data-turn-id = 轮 id
    expect(msg.blocks).toEqual([
      { id: "turn-a:thought", kind: "thought", content: "先巡检再下结论" },
      {
        id: "card-1",
        kind: "component",
        toolCallId: "card-1",
        componentName: "console/toolcall",
        status: "done",
        args: {},
        result: textCard,
      },
      { id: "turn-a:text:1", kind: "text", content: "结论正文" },
    ]);
  });

  it("component 块产物零中文文案（呈现归组件层 CardRenderer）", () => {
    const msg = turnToChatMessage({
      id: "t", role: "assistant", content: "", timestamp: 1,
      cards: [textCard],
      blocks: [{ kind: "card", cardId: "card-1" }],
    });
    expect(JSON.stringify(msg.blocks)).not.toMatch(/[\u4e00-\u9fff]/);
  });

  it("分段思考交错：首段 thought 先行，后续 thought 块按 blocks 时序内联（展示交错契约）", () => {
    const turn: TurnView = {
      id: "turn-i",
      role: "assistant",
      content: "最终回答",
      timestamp: 3,
      thought: "开场思考段",
      cards: [textCard],
      blocks: [
        { kind: "card", cardId: "card-1" },
        { kind: "thought", content: "工具结果后的再思考" },
        { kind: "text", content: "最终回答" },
      ],
    };
    const msg = turnToChatMessage(turn);
    expect(msg.blocks).toEqual([
      { id: "turn-i:thought", kind: "thought", content: "开场思考段" },
      {
        id: "card-1",
        kind: "component",
        toolCallId: "card-1",
        componentName: "console/toolcall",
        status: "done",
        args: {},
        result: textCard,
      },
      { id: "turn-i:thought:1", kind: "thought", content: "工具结果后的再思考" },
      { id: "turn-i:text:2", kind: "text", content: "最终回答" },
    ]);
  });
});

describe("索引辅助", () => {
  const turns: TurnView[] = [
    { id: "tu", role: "user", content: "q", timestamp: 1 },
    { id: "ta", role: "assistant", content: "a", timestamp: 2, cards: [textCard] },
  ];

  it("turnIndexById / cardTurnIndex / turnsToChatMessages", () => {
    expect(turnIndexById(turns)["ta"]).toBe(turns[1]);
    expect(cardTurnIndex(turns)["card-1"]).toBe("ta");
    expect(turnsToChatMessages(turns)).toHaveLength(2);
  });
});
