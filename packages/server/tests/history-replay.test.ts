/**
 * 单快照重放（W2 S-based）+ 评审 R5 回归：
 * - 正常路径：快照含此前轮次 → 单次重放得到完整历史，提问不重复、system 不重复；
 * - 锚定失败：存库 prompt 与快照消息文本不一致时，轮次必须**保留**（位置兜底），不得静默丢弃；
 * - 压缩：被折叠轮次不进上下文，摘要只出现一次。
 */
import { describe, it, expect } from "vitest";
import { buildHistoryMessages } from "../src/core/history-builder.js";
import type { SessionEntity, TurnEntity } from "../src/storage/interfaces.js";

function turn(id: string, prompt: string, content: string): TurnEntity {
  return {
    id, sessionId: "s1", prompt, content, status: "done", stepCount: 1,
    checkpoints: [{ id: `cp-${id}`, turnId: id, stepIndex: 1, snapshotAt: 1 }],
    createdAt: 1,
  };
}

const session = (
  turns: TurnEntity[],
  compaction?: SessionEntity["compaction"],
  archives?: SessionEntity["archives"]
) =>
  ({ turns, compaction, archives }) as Pick<
    SessionEntity,
    "turns" | "compaction" | "archives"
  >;

describe("buildHistoryMessages · 单快照重放", () => {
  it("快照含此前轮次：一次重放得到完整历史，当前提问不重复", () => {
    const turns = [turn("t1", "第一问", "第一答"), turn("t2", "第二问", "第二答")];
    const snapshot = [
      { role: "system", content: "SYS" },
      { role: "user", content: "第一问" },
      { role: "assistant", content: "第一答" },
      { role: "user", content: "第二问" },
      { role: "assistant", content: "第二答" },
    ] as never;

    const msgs = buildHistoryMessages({ session: session(turns), currentPrompt: "第三问", latestSnapshot: snapshot });
    const text = JSON.stringify(msgs);
    expect(text).toContain("第一问");
    expect(text).toContain("第一答");
    expect(text).toContain("第二问");
    expect(text).toContain("第三问");
    // system 由调用方压入，重放不带
    expect(msgs.filter((m) => m.role === "system")).toHaveLength(0);
    // 提问只出现一次
    expect(text.split("第一问").length - 1).toBe(1);
    // 最后一条是当前提问
    expect(msgs[msgs.length - 1]).toEqual({ role: "user", content: "第三问" });
  });

  it("锚定失败（prompt 文本被改写）时轮次仍保留（R5：位置兜底，不静默丢弃）", () => {
    const turns = [turn("t1", "原始提问", "第一答")];
    // 快照里的 user 文本与存库 prompt 不一致（附件内联/规范化场景）
    const snapshot = [
      { role: "user", content: "[附件] notes.txt\n原始提问" },
      { role: "assistant", content: "第一答" },
    ] as never;

    const msgs = buildHistoryMessages({ session: session(turns), currentPrompt: "追问", latestSnapshot: snapshot });
    const text = JSON.stringify(msgs);
    // 关键：该轮 prompt 不能消失
    expect(text).toContain("原始提问");
    expect(text).toContain("第一答");
  });

  it("压缩：被折叠轮次不进上下文，摘要只出现一次", () => {
    const turns = [turn("t1", "旧问", "旧答"), turn("t2", "新问", "新答")];
    const snapshot = [
      { role: "user", content: "SUMMARY: 之前的对话摘要" },
      { role: "user", content: "新问" },
      { role: "assistant", content: "新答" },
    ] as never;
    const compaction = { compactedTurnCount: 1, summary: "SUMMARY: 之前的对话摘要", checkpointId: "cp-x", beforeTokens: 1, afterTokens: 1, compactedAt: 1 } as SessionEntity["compaction"];

    const msgs = buildHistoryMessages({ session: session(turns, compaction), currentPrompt: "继续", latestSnapshot: snapshot });
    const text = JSON.stringify(msgs);
    expect(text).not.toContain("旧问");
    expect(text).toContain("新问");
    expect(text.split("SUMMARY: 之前的对话摘要").length - 1).toBe(1);
  });

  it("无 latestSnapshot（inline 形态）仍走逐轮回放，行为不变", () => {
    const turns = [turn("t1", "旧问", "旧答")];
    turns[0].checkpoints = [
      { id: "cp-1", turnId: "t1", stepIndex: 1, snapshotAt: 1, messagesSnapshot: [
        { role: "user", content: "旧问" }, { role: "assistant", content: "旧答" },
      ] } as never,
    ];
    const msgs = buildHistoryMessages({ session: session(turns), currentPrompt: "新问" });
    const text = JSON.stringify(msgs);
    expect(text).toContain("旧问");
    expect(text).toContain("旧答");
  });
});

describe("buildHistoryMessages · 压力警告消息透传（TASK-104）", () => {
  it("快照中的压力警告 user 消息按原序透传，不进轮次锚定（对齐斜杠注入口径）", () => {
    const turns = [turn("t1", "第一问", "第一答"), turn("t2", "第二问", "第二答")];
    const snapshot = [
      { role: "user", content: "第一问" },
      { role: "assistant", content: "第一答" },
      { role: "user", content: "【上下文压力提示】 当前上下文占用较高，建议归档。" },
      { role: "user", content: "第二问" },
      { role: "assistant", content: "第二答" },
    ] as never;

    const msgs = buildHistoryMessages({
      session: session(turns),
      currentPrompt: "第三问",
      latestSnapshot: snapshot,
    });
    const text = JSON.stringify(msgs);
    // 警告消息保留
    expect(text).toContain("【上下文压力提示】");
    // 不消费锚定：两条真实提问各自出现一次，顺序保持
    expect(text.split("第一问").length - 1).toBe(1);
    expect(text.split("第二问").length - 1).toBe(1);
    // 警告在第一答之后、第二问之前（原序）
    const idxAck1 = text.indexOf("第一答");
    const idxWarn = text.indexOf("【上下文压力提示】");
    const idxQ2 = text.indexOf("第二问");
    expect(idxAck1).toBeLessThan(idxWarn);
    expect(idxWarn).toBeLessThan(idxQ2);
  });
});

describe("buildHistoryMessages · 模型自管归档投影（TASK-106）", () => {
  const fourTurns = [
    turn("t1", "任务一", "答一"),
    turn("t2", "任务二", "答二"),
    turn("t3", "任务三", "答三"),
    turn("t4", "任务四", "答四"),
  ];
  const fullSnapshot = [
    { role: "user", content: "任务一" },
    { role: "assistant", content: "答一" },
    { role: "user", content: "任务二" },
    { role: "assistant", content: "答二" },
    { role: "user", content: "任务三" },
    { role: "assistant", content: "答三" },
    { role: "user", content: "任务四" },
    { role: "assistant", content: "答四" },
  ];
  const archives = [
    {
      id: "arc-1",
      fromTurn: 0,
      toTurn: 1,
      summary: "前两轮要点",
      tags: ["setup"],
      originalMessages: [],
      beforeTokens: 1000,
      afterTokens: 100,
      createdAt: 1,
    },
  ];

  it("abort 竞态形态（快照含 pre-splice 原文）：归档轮跳过、stub 注入、后续轮完整", () => {
    const msgs = buildHistoryMessages({
      session: session(fourTurns, undefined, archives),
      currentPrompt: "追问",
      latestSnapshot: fullSnapshot,
    } as never);
    const text = JSON.stringify(msgs);
    expect(text).toContain("前两轮要点"); // 规范 stub 注入
    expect(text).not.toContain("任务一");
    expect(text).not.toContain("答一");
    expect(text).not.toContain("任务二");
    expect(text).not.toContain("答二");
    expect(text).toContain("任务三");
    expect(text).toContain("答三");
    expect(text).toContain("任务四");
    expect(text).toContain("答四");
    expect(text.split("前两轮要点").length - 1).toBe(1); // stub 只出现一次
    expect(msgs[msgs.length - 1]).toEqual({ role: "user", content: "追问" });
  });

  it("post-splice 形态（快照含 in-flight stub 副本）：不重复注入", () => {
    const snapshot = [
      ...fullSnapshot.slice(0, 4),
      { role: "user", content: "【已归档 arc-1 · tags: setup】\n前两轮要点" },
      ...fullSnapshot.slice(4),
    ];
    const msgs = buildHistoryMessages({
      session: session(fourTurns, undefined, archives),
      currentPrompt: "追问",
      latestSnapshot: snapshot,
    } as never);
    const text = JSON.stringify(msgs);
    expect(text.split("前两轮要点").length - 1).toBe(1);
    expect(text).toContain("任务三");
  });

  it("逐轮回放路径（inline，无快照）：归档轮跳过 + stub 注入", () => {
    const msgs = buildHistoryMessages({
      session: session(fourTurns, undefined, archives),
      currentPrompt: "追问",
    } as never);
    const text = JSON.stringify(msgs);
    expect(text).toContain("前两轮要点");
    expect(text).not.toContain("任务一");
    expect(text).not.toContain("任务二");
    expect(text).toContain("任务三");
    expect(text).toContain("任务四");
  });

  it("compaction 与 archives 并存：两类折叠互不干扰、各自注入", () => {
    const compaction = {
      compactedTurnCount: 1,
      summary: "[上下文压缩摘要] 手动压缩要点",
      checkpointId: "cp-x",
      beforeTokens: 9000,
      afterTokens: 4000,
      compactedAt: 1,
    };
    const archived = [{ ...archives[0], fromTurn: 1, toTurn: 2 }];
    const msgs = buildHistoryMessages({
      session: session(fourTurns, compaction, archived),
      currentPrompt: "追问",
      latestSnapshot: fullSnapshot,
    } as never);
    const text = JSON.stringify(msgs);
    expect(text).toContain("手动压缩要点");
    expect(text).toContain("前两轮要点");
    expect(text).not.toContain("任务一"); // compaction 折叠
    expect(text).not.toContain("任务二"); // archive 折叠
    expect(text).not.toContain("任务三"); // archive 折叠
    expect(text).toContain("任务四");
    expect(text).toContain("答四");
  });

  it("斜杠注入透传不受归档影响（归档区间外的注解消息保留）", () => {
    const snapshot = [
      ...fullSnapshot.slice(0, 4),
      { role: "user", content: "用户通过 /skill 技能，正文……" },
      ...fullSnapshot.slice(4),
    ];
    const msgs = buildHistoryMessages({
      session: session(fourTurns, undefined, archives),
      currentPrompt: "追问",
      latestSnapshot: snapshot,
    } as never);
    const text = JSON.stringify(msgs);
    expect(text).toContain("用户通过 /skill");
    expect(text).not.toContain("任务一");
  });
});

describe("归档区间内的注入消息（CTX 评审 R-2 回归）", () => {
  it("归档轮内的压力警告随块被吞，不透传进重建历史", () => {
    const turns = [
      turn("t1", "任务一", "答一"),
      turn("t2", "任务二", "答二"),
    ];
    const archives = [
      {
        id: "arc-1",
        fromTurn: 0,
        toTurn: 0,
        summary: "第一轮要点",
        tags: ["a"],
        originalMessages: [],
        beforeTokens: 100,
        afterTokens: 10,
        createdAt: 1,
      },
    ];
    const snapshot = [
      { role: "user", content: "任务一" },
      { role: "assistant", content: "答一上" },
      { role: "user", content: "【上下文压力提示】 占用较高" }, // 归档轮内的警告
      { role: "assistant", content: "答一下" },
      { role: "user", content: "任务二" },
      { role: "assistant", content: "答二" },
    ] as never;
    const msgs = buildHistoryMessages({
      session: session(turns, undefined, archives),
      currentPrompt: "追问",
      latestSnapshot: snapshot,
    } as never);
    const text = JSON.stringify(msgs);
    expect(text).not.toContain("上下文压力提示"); // 归档区间内的警告不泄漏
    expect(text).not.toContain("任务一");
    expect(text).toContain("任务二");
    expect(text).toContain("答二");
  });

  it("归档区间外的压力警告仍正常透传", () => {
    const turns = [turn("t1", "任务一", "答一"), turn("t2", "任务二", "答二")];
    const archives = [
      {
        id: "arc-1",
        fromTurn: 0,
        toTurn: 0,
        summary: "第一轮要点",
        tags: ["a"],
        originalMessages: [],
        beforeTokens: 100,
        afterTokens: 10,
        createdAt: 1,
      },
    ];
    const snapshot = [
      { role: "user", content: "任务一" },
      { role: "assistant", content: "答一" },
      { role: "user", content: "任务二" },
      { role: "user", content: "【上下文压力提示】 占用较高" }, // 任务二轮内的警告（未归档）
      { role: "assistant", content: "答二" },
    ] as never;
    const msgs = buildHistoryMessages({
      session: session(turns, undefined, archives),
      currentPrompt: "追问",
      latestSnapshot: snapshot,
    } as never);
    const text = JSON.stringify(msgs);
    expect(text).toContain("上下文压力提示"); // 未归档轮次的警告保留
    expect(text).toContain("任务二");
  });
});
