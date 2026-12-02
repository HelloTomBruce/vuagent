import { describe, expect, it } from "vitest";
import {
  ARCHIVE_STUB_PREFIX,
  ContextCompactor,
  matchTurnAnchor,
  splitTurnBlocks,
  type ChatMessage,
} from "../src/core/context-compactor.js";
import {
  LiveContextHandle,
  type ContextArchiveLimits,
} from "../src/core/context-handle.js";
import { createContextStatusTool } from "../src/tools/system/context-tools.js";
import { CONTEXT_PRESSURE_PREFIX, SLASH_SKILL_INJECTION_PREFIX } from "../src/core/history-builder.js";
import type { ContextArchiveEntity } from "../src/storage/interfaces.js";
import type { ToolExecutionContext } from "../src/core/types.js";

/** 构造一段带工具调用配对的典型对话（system + 2 轮次块 + 尾部 assistant） */
function sampleMessages(): ChatMessage[] {
  return [
    { role: "system", content: "你是助手" },
    { role: "user", content: "第一轮提问：读取文件并修复 bug" },
    {
      role: "assistant",
      content: undefined,
      tool_calls: [
        { id: "call-1", type: "function", function: { name: "fs_read", arguments: '{"filePath":"a.ts"}' } },
      ],
    },
    { role: "tool", tool_call_id: "call-1", name: "fs_read", content: "文件内容……" },
    { role: "assistant", content: "已修复。" },
    { role: "user", content: "第二轮提问：跑一下测试" },
    { role: "assistant", content: "测试通过。" },
  ];
}

function makeHandle(messages: ChatMessage[], opts?: { window?: number; ratio?: number }) {
  return new LiveContextHandle({
    messages,
    compactor: new ContextCompactor(),
    effectiveWindowTokens: opts?.window ?? 100_000,
    budgetRatio: opts?.ratio ?? 0.85,
  });
}

describe("LiveContextHandle.listBlocks（TASK-104 观察通道）", () => {
  it("块划分与 manualCompact 同口径：user 起新块，system 摘离", () => {
    const handle = makeHandle(sampleMessages());
    const blocks = handle.listBlocks();
    expect(blocks).toHaveLength(2); // system 跳过；两条 user 各起一块
    expect(blocks[0].startMsgIndex).toBe(1);
    expect(blocks[0].endMsgIndex).toBe(4); // 第一轮：user + assistant(tool_calls) + tool + assistant
    expect(blocks[1].startMsgIndex).toBe(5);
    expect(blocks[1].endMsgIndex).toBe(6);
  });

  it("roles 摘要反映工具调用配对，preview 取块首正文前 80 字", () => {
    const blocks = makeHandle(sampleMessages()).listBlocks();
    expect(blocks[0].roles).toBe("user→assistant×2+tool×1");
    expect(blocks[1].roles).toBe("user→assistant×1");
    expect(blocks[0].preview).toContain("第一轮提问");
  });

  it("斜杠技能注入消息开头的块标记不可归档（不对应任何 turn.prompt）", () => {
    const messages: ChatMessage[] = [
      { role: "user", content: `${SLASH_SKILL_INJECTION_PREFIX}某技能，正文……` },
      { role: "assistant", content: "已按技能执行。" },
      { role: "user", content: "正常提问" },
    ];
    const blocks = makeHandle(messages).listBlocks();
    expect(blocks[0].anchorable).toBe(false);
    expect(blocks[1].anchorable).toBe(true);
  });

  it("首条消息非 user 时也起块（与 manualCompact 兜底口径一致）", () => {
    const messages: ChatMessage[] = [
      { role: "assistant", content: "孤立的 assistant 开场" },
      { role: "user", content: "提问" },
    ];
    const blocks = makeHandle(messages).listBlocks();
    expect(blocks).toHaveLength(2);
    expect(blocks[0].startMsgIndex).toBe(0);
  });

  it("活引用语义：archive 投影（CTX-B）落地前，外部 push 立刻反映在 listBlocks/estimate", () => {
    const messages = sampleMessages();
    const handle = makeHandle(messages);
    const before = handle.listBlocks().length;
    messages.push({ role: "user", content: "第三轮提问" }, { role: "assistant", content: "好的。" });
    expect(handle.listBlocks().length).toBe(before + 1);
  });
});

describe("LiveContextHandle.estimate（读数与剩余预算）", () => {
  it("totalTokens/parts 与 ContextCompactor 同口径，remaining = budget − total", () => {
    const messages = sampleMessages();
    const compactor = new ContextCompactor();
    const handle = makeHandle(messages, { window: 100_000, ratio: 0.85 });
    const est = handle.estimate();
    expect(est.totalTokens).toBe(compactor.estimateTokens(messages));
    expect(est.parts).toEqual(compactor.estimateParts(messages));
    expect(est.budgetTokens).toBe(85_000);
    expect(est.remainingTokens).toBe(85_000 - est.totalTokens);
  });

  it("块 token 之和 = 总 token − 2（对话边界）− system 段（块划分摘离 system）", () => {
    const messages = sampleMessages();
    const compactor = new ContextCompactor();
    const handle = makeHandle(messages);
    const est = handle.estimate();
    const blockSum = handle.listBlocks().reduce((acc, b) => acc + b.tokens, 0);
    const systemTokens =
      compactor.estimateTokens(messages.filter((m) => m.role === "system")) - 2;
    expect(blockSum).toBe(est.totalTokens - 2 - systemTokens);
  });
});

describe("P0 fail-closed 与通道开放后的行为（TASK-104/105）", () => {
  it("listArchives 无归档时恒为空数组", () => {
    expect(makeHandle(sampleMessages()).listArchives()).toEqual([]);
  });

  it("recallArchive 无匹配：total 0 + 检索指引", async () => {
    const handle = makeHandle(sampleMessages());
    const r = (await handle.recallArchive({ tag: "nope" })) as { total: number; hint: string };
    expect(r.total).toBe(0);
    expect(r.hint).toContain("context_status");
  });
});

describe("context_status 工具与 ctx.contextHandle 穿线（评审修复：替代 broker 单槽）", () => {
  it("ctx 携带句柄：返回读数 + 块列表 + 空归档库存", async () => {
    const messages = sampleMessages();
    const tool = createContextStatusTool();
    const result = (await tool.execute({
      toolCallId: "t1",
      args: {},
      contextHandle: makeHandle(messages, { window: 100_000 }),
    } as unknown as ToolExecutionContext)) as {
      estimate: { totalTokens: number; remainingTokens: number };
      blocks: unknown[];
      archives: unknown[];
    };
    const expectedTotal = new ContextCompactor().estimateTokens(messages);
    expect(result.estimate.totalTokens).toBe(expectedTotal);
    expect(result.estimate.remainingTokens).toBe(85_000 - expectedTotal);
    expect(Array.isArray(result.blocks)).toBe(true);
    expect(result.blocks).toHaveLength(2);
    expect(result.archives).toEqual([]);
  });

  it("ctx 缺句柄（轮外/宿主未注入）：fail-closed 报错", async () => {
    const tool = createContextStatusTool();
    await expect(
      tool.execute({ toolCallId: "t2", args: {} } as unknown as ToolExecutionContext)
    ).rejects.toThrow(/仅在 agent 轮次执行期间可用/);
  });
});
/* ================================================================
 * 模型自管归档（TASK-105）：V1–V7 校验 + 成功路径 + recall + 隔离
 * ================================================================ */

/** 四轮对话 fixture：块 i 首条 user = turns[i].prompt，各块带足量正文保证释放 token */
function archiveFixture() {
  const turns = [
    { prompt: "任务一：初始化项目" },
    { prompt: "任务二：实现登录" },
    { prompt: "任务三：写测试" },
    { prompt: "任务四：部署" },
  ];
  const filler = (w: string) => `。${w}。${w.repeat(400)}`;
  const messages: ChatMessage[] = [
    { role: "system", content: "SYS" },
    { role: "user", content: turns[0].prompt },
    { role: "assistant", content: `完成脚手架${filler("细节")}` },
    { role: "user", content: turns[1].prompt },
    { role: "assistant", content: `登录完成${filler("日志")}` },
    { role: "user", content: turns[2].prompt },
    { role: "assistant", content: `测试完成${filler("断言")}` },
    { role: "user", content: turns[3].prompt },
    { role: "assistant", content: `部署完成${filler("步骤")}` },
  ];
  return { turns, messages };
}

interface FixtureOpts {
  turns?: Array<{ prompt: string }>;
  limits?: Partial<ContextArchiveLimits>;
  initialArchives?: ContextArchiveEntity[];
  persistArchives?: (a: ContextArchiveEntity[]) => Promise<void>;
  messages?: ChatMessage[];
  window?: number;
  onEvent?: (event: { kind: "archived" | "recalled" | "rejected"; detail: string }) => void;
}

function makeArchiveHandle(opts: FixtureOpts = {}) {
  const messages = opts.messages ?? archiveFixture().messages;
  const handle = new LiveContextHandle({
    messages,
    compactor: new ContextCompactor(),
    effectiveWindowTokens: opts.window ?? 100_000,
    budgetRatio: 0.85,
    session: { id: "s1", turns: opts.turns ?? archiveFixture().turns },
    initialArchives: opts.initialArchives,
    limits: opts.limits,
    persistArchives: opts.persistArchives,
    onEvent: opts.onEvent,
  });
  return { handle, messages };
}

const ARCHIVE_01 = { startBlock: 0, endBlock: 1, summary: "前两个任务的要点", tags: ["setup"] };

describe("archiveRange · V1–V7 校验闸门（TASK-105）", () => {
  it("V1 连续前缀扩展：startBlock 必须是第一个可归档块", async () => {
    const { handle } = makeArchiveHandle();
    await expect(handle.archiveRange({ ...ARCHIVE_01, startBlock: 1 })).rejects.toThrow(
      /startBlock 必须是第一个可归档块（当前为 0/
    );
  });

  it("V2 末尾保护：endBlock 不得覆盖最后 keepRecentTurns 个可归档块", async () => {
    const { handle } = makeArchiveHandle();
    // 4 个可归档块、keepRecent=2 → 最多归档到块 1
    await expect(handle.archiveRange({ ...ARCHIVE_01, endBlock: 2 })).rejects.toThrow(
      /最多归档到块 1/
    );
  });

  it("V2 可归档块不足（全被保护）时明确拒绝", async () => {
    const { turns, messages } = archiveFixture();
    // 只留 2 轮 → 可归档 2 个 = keepRecent → 无法归档
    const twoTurns = { turns: turns.slice(2), messages: messages.slice(5) };
    const { handle } = makeArchiveHandle(twoTurns);
    await expect(handle.archiveRange(ARCHIVE_01)).rejects.toThrow(/可归档块不足/);
  });

  it("V3 范围含不可锚定块（斜杠注入）时拒绝并提示拆分", async () => {
    const { turns, messages } = archiveFixture();
    // 在任务二块后插入斜杠注入消息（起独立块、锚定失败）：块序 t1(0) t2(1) 注入(2) t3(3) t4(4)
    messages.splice(5, 0, {
      role: "user",
      content: `${SLASH_SKILL_INJECTION_PREFIX}compact 技能，正文……`,
    });
    const { handle } = makeArchiveHandle({ turns, messages, limits: { keepRecentTurns: 1 } });
    // keepRecent=1 → 最多归档到块 3；范围 [0..3] 含注入块 2 → V3 拒绝并提示拆分
    await expect(handle.archiveRange({ ...ARCHIVE_01, endBlock: 3 })).rejects.toThrow(
      /块 2 不可归档.*缩小到 \[0, 1\].*从块 3/
    );
  });

  it("V3 但不阻断活跃度：跳过注入块后，后续可归档块仍可作为新的起点", async () => {
    const { turns, messages } = archiveFixture();
    messages.splice(5, 0, {
      role: "user",
      content: `${SLASH_SKILL_INJECTION_PREFIX}compact 技能，正文……`,
    });
    const persisted: ContextArchiveEntity[][] = [];
    const { handle } = makeArchiveHandle({
      turns,
      messages,
      limits: { keepRecentTurns: 1 },
      persistArchives: async (a) => {
        persisted.push(a);
      },
    });
    // 注入块在原块序 2（t1=0, t2=1, 注入=2, t3=3, t4=4）
    // 先归档 [0..1]，注入块保留在上下文；重编号后（stub=0, 注入=1, t3=2, t4=3）
    // 下一个可归档起点应为块 2
    await handle.archiveRange({ startBlock: 0, endBlock: 1, summary: "第一批", tags: ["a"] });
    const blocks = handle.listBlocks();
    const firstArchiveable = blocks.find((b) => b.anchorable)!;
    expect(firstArchiveable.index).toBe(2);
    expect(firstArchiveable.preview).toContain("任务三");
  });

  it("V5 省量阈值：释放不足 minFreedTokens 时拒绝", async () => {
    const { handle } = makeArchiveHandle({ limits: { minFreedTokens: 1_000_000 } });
    await expect(handle.archiveRange(ARCHIVE_01)).rejects.toThrow(/仅能释放 \d+ tokens（低于阈值/);
  });

  it("V6 体积上限：原文序列化超限拒绝并提示缩小范围", async () => {
    const { handle } = makeArchiveHandle({ limits: { maxOriginalBytes: 256 } });
    await expect(handle.archiveRange(ARCHIVE_01)).rejects.toThrow(/体积超限/);
  });

  it("V7 写库失败：归档拒绝、in-flight 消息与库存均不动", async () => {
    const { handle, messages } = makeArchiveHandle({
      persistArchives: async () => {
        throw new Error("db down");
      },
    });
    const snapshotBefore = JSON.stringify(messages);
    await expect(handle.archiveRange(ARCHIVE_01)).rejects.toThrow(/db down/);
    expect(JSON.stringify(messages)).toBe(snapshotBefore);
    expect(handle.listArchives()).toHaveLength(0);
  });

  it("V4 防御：空摘要 / 空 tags 拒绝（schema 之外的语义兜底）", async () => {
    const { handle } = makeArchiveHandle();
    await expect(
      handle.archiveRange({ ...ARCHIVE_01, summary: "   " })
    ).rejects.toThrow(/summary 不能为空/);
    await expect(
      handle.archiveRange({ ...ARCHIVE_01, tags: [] })
    ).rejects.toThrow(/1–5 个 kebab-case 标签/);
  });
});

describe("archiveRange · 成功路径与投影", () => {
  it("归档 [0..1]：stub 就位、库存落账、轮次区间锚定正确、afterTokens 精确", async () => {
    const persisted: ContextArchiveEntity[][] = [];
    const { handle, messages } = makeArchiveHandle({
      persistArchives: async (a) => {
        persisted.push(a);
      },
    });
    const before = new ContextCompactor().estimateTokens(messages);
    const result = await handle.archiveRange(ARCHIVE_01);

    // stub 就位在原区间头部位置（messages[1]，system 之后）
    expect(messages[1].role).toBe("user");
    expect(String(messages[1].content).startsWith(ARCHIVE_STUB_PREFIX)).toBe(true);
    expect(String(messages[1].content)).toContain("前两个任务的要点");
    expect(messages).toHaveLength(9 - 4 + 1); // 9 条 → 替换 4 条为 1 条

    // 库存与持久化：persist 收到的数组即完整事实源，且字段完整（V7 落库时序）
    expect(handle.listArchives()).toHaveLength(1);
    expect(persisted).toHaveLength(1);
    const entity = persisted[0][0];
    expect(entity.id).toBe(result.archiveId);
    expect(entity.fromTurn).toBe(0);
    expect(entity.toTurn).toBe(1);
    expect(entity.tags).toEqual(["setup"]);
    expect(entity.originalMessages).toHaveLength(4); // 两个块各 2 条
    expect(entity.beforeTokens).toBe(before);
    expect(entity.afterTokens).toBe(before - result.freedTokens);

    // freed 达标（filler 保证）
    expect(result.freedTokens).toBeGreaterThanOrEqual(1000);
  });

  it("归档后 stub 块不可再归档，下一可归档起点正确（同轮连续归档语义）", async () => {
    const { handle } = makeArchiveHandle({ limits: { keepRecentTurns: 1 } });
    await handle.archiveRange({ ...ARCHIVE_01, summary: "第一批", tags: ["a"] });
    const blocks = handle.listBlocks();
    expect(blocks[0].anchorable).toBe(false); // stub 块
    expect(blocks[0].preview).toContain(ARCHIVE_STUB_PREFIX.slice(0, 4));
    // 可归档起点 = 块 1（任务三；块 0 为 stub）
    const firstArchiveable = blocks.find((b) => b.anchorable)!;
    expect(firstArchiveable.index).toBe(1);
    expect(firstArchiveable.preview).toContain("任务三");
    // 用旧起点再归档会被 V1 拦截
    await expect(
      handle.archiveRange({ startBlock: 0, endBlock: 2, summary: "第二批", tags: ["b"] })
    ).rejects.toThrow(/startBlock 必须是第一个可归档块（当前为 1/);
  });

  it("initialArchives 恢复：重启后 handle 携带既有归档（stub 由投影重建，CTX-C 接线）", async () => {
    const legacy: ContextArchiveEntity[] = [
      {
        id: "arc-old",
        fromTurn: 0,
        toTurn: 0,
        summary: "旧归档",
        tags: ["old"],
        originalMessages: [{ role: "user", content: "任务一：初始化项目" }],
        beforeTokens: 5000,
        afterTokens: 3000,
        createdAt: 1,
      },
    ];
    const { handle } = makeArchiveHandle({ initialArchives: legacy });
    expect(handle.listArchives()).toHaveLength(1);
    const recalled = (await handle.recallArchive({ tag: "old", full: true })) as {
      messages: Array<{ message: unknown }>;
    };
    expect(recalled.messages).toHaveLength(1);
  });
});

describe("recallArchive · 找回通道", () => {
  async function archivedHandle() {
    const { handle } = makeArchiveHandle();
    await handle.archiveRange({ ...ARCHIVE_01, summary: "初始化与登录要点", tags: ["setup", "decisions"] });
    return handle;
  }

  it("无匹配：total 0 + 检索指引", async () => {
    const handle = await archivedHandle();
    const r = (await handle.recallArchive({ tag: "nope" })) as { total: number };
    expect(r.total).toBe(0);
  });

  it("tag 精确匹配；不带参数返回全部元数据", async () => {
    const handle = await archivedHandle();
    expect(((await handle.recallArchive({ tag: "setup" })) as { total: number }).total).toBe(1);
    expect(((await handle.recallArchive({ tag: "other" })) as { total: number }).total).toBe(0);
    expect(((await handle.recallArchive({})) as { total: number }).total).toBe(1);
  });

  it("keyword 摘要/原文模糊匹配（大小写不敏感）", async () => {
    const handle = await archivedHandle();
    expect(((await handle.recallArchive({ keyword: "登录" })) as { total: number }).total).toBe(1); // 摘要命中
    expect(((await handle.recallArchive({ keyword: "任务一" })) as { total: number }).total).toBe(1); // 原文命中
    expect(((await handle.recallArchive({ keyword: "部署" })) as { total: number }).total).toBe(0); // 未归档内容
    expect(((await handle.recallArchive({ keyword: "NOT-EXIST-WORD" })) as { total: number }).total).toBe(0);
  });

  it("full 分页：offset/limit 生效、hasMore 正确", async () => {
    const handle = await archivedHandle();
    const page1 = (await handle.recallArchive({ tag: "setup", full: true, limit: 1 })) as {
      total: number;
      hasMore: boolean;
      messages: unknown[];
    };
    expect(page1.total).toBe(4);
    expect(page1.messages).toHaveLength(1);
    expect(page1.hasMore).toBe(true);
    const page2 = (await handle.recallArchive({
      tag: "setup",
      full: true,
      offset: 3,
      limit: 10,
    })) as { messages: unknown[]; hasMore: boolean };
    expect(page2.messages).toHaveLength(1);
    expect(page2.hasMore).toBe(false);
  });
});

describe("跨会话隔离", () => {
  it("两个会话的 handle 归档互不可见", async () => {
    const { handle: h1 } = makeArchiveHandle();
    const f2 = archiveFixture();
    const persisted2: ContextArchiveEntity[][] = [];
    const h2 = new LiveContextHandle({
      messages: f2.messages,
      compactor: new ContextCompactor(),
      effectiveWindowTokens: 100_000,
      budgetRatio: 0.85,
      session: { id: "s2", turns: f2.turns },
      persistArchives: async (a) => {
        persisted2.push(a);
      },
    });
    await h1.archiveRange(ARCHIVE_01);
    expect(h1.listArchives()).toHaveLength(1);
    expect(h2.listArchives()).toHaveLength(0);
    expect(persisted2).toHaveLength(0);
  });
});

describe("splitTurnBlocks / matchTurnAnchor（抽取共用基元）", () => {
  it("缺省口径：任何 user 起新块（manualCompact 行为不变）", () => {
    const msgs: ChatMessage[] = [
      { role: "system", content: "S" },
      { role: "user", content: "q1" },
      { role: "assistant", content: "a1" },
      { role: "user", content: `${CONTEXT_PRESSURE_PREFIX} 提示` },
      { role: "assistant", content: "a2" },
    ];
    const blocks = splitTurnBlocks(msgs);
    expect(blocks).toHaveLength(2); // q1+a1 / 警告+a2（缺省口径：警告起新块，后续并入）
    expect(blocks[1].messages[0].content).toContain("上下文压力提示");
  });

  it("annotationAware 口径：压力警告并入当前块（模型自管归档）", () => {
    const msgs: ChatMessage[] = [
      { role: "user", content: "q1" },
      { role: "assistant", content: "a1" },
      { role: "user", content: `${CONTEXT_PRESSURE_PREFIX} 提示` },
      { role: "assistant", content: "a2" },
      { role: "user", content: "q2" },
    ];
    const blocks = splitTurnBlocks(msgs, { annotationAware: true });
    expect(blocks).toHaveLength(2);
    expect(blocks[0].messages).toHaveLength(4); // q1+a1+警告+a2
    expect(blocks[1].messages[0].content).toBe("q2");
  });

  it("matchTurnAnchor：精确命中 / 图片注记剥除 / parts 首文本 / 未命中 -1", () => {
    const prompts = ["任务一", "任务二"];
    expect(matchTurnAnchor("任务一", prompts)).toBe(0);
    expect(matchTurnAnchor("任务二\n[图片]", prompts)).toBe(1);
    expect(matchTurnAnchor("任务二\n[图片]×3", prompts)).toBe(1);
    expect(
      matchTurnAnchor(
        [{ type: "text", text: "任务一" }, { type: "image_url", image_url: { url: "x" } }],
        prompts
      )
    ).toBe(0);
    expect(matchTurnAnchor("别的提问", prompts)).toBe(-1);
    expect(matchTurnAnchor([{ type: "image_url", image_url: { url: "x" } }], prompts)).toBe(-1);
  });
});

describe("onEvent 事件上报（TASK-106）", () => {
  it("rejected（写库失败）/ archived（成功）/ recalled（找回）三种事件按序上报", async () => {
    const events: string[] = [];
    const failing = makeArchiveHandle({
      onEvent: (e) => events.push(e.kind),
      persistArchives: async () => {
        throw new Error("boom");
      },
    });
    await expect(failing.handle.archiveRange(ARCHIVE_01)).rejects.toThrow("boom");
    expect(events).toEqual(["rejected"]);

    const ok: string[] = [];
    const good = makeArchiveHandle({ onEvent: (e) => ok.push(e.kind) });
    await good.handle.archiveRange(ARCHIVE_01);
    await good.handle.recallArchive({ tag: "setup" });
    expect(ok).toEqual(["archived", "recalled"]);
  });

  it("rejected 事件携带可自愈的错误文案（校验拒绝）", async () => {
    const events: Array<{ kind: string; detail: string }> = [];
    const { handle } = makeArchiveHandle({ onEvent: (e) => events.push(e) });
    await expect(
      handle.archiveRange({ ...ARCHIVE_01, startBlock: 1 })
    ).rejects.toThrow();
    expect(events[0].kind).toBe("rejected");
    expect(events[0].detail).toContain("第一个可归档块");
  });
});

describe("archiveRange 并发安全（评审 R-3，Critical 回归）", () => {
  it("并行两次归档：第二次被 V1 拒绝，未归档轮次原文不丢", async () => {
    const filler = (w: string) => `。${w.repeat(500)}`;
    const turns = [{ prompt: "A" }, { prompt: "B" }, { prompt: "C" }, { prompt: "D" }];
    const messages: ChatMessage[] = [
      { role: "system", content: "S" },
      { role: "user", content: "A" },
      { role: "assistant", content: `a${filler("甲")}` },
      { role: "user", content: "B" },
      { role: "assistant", content: `b${filler("乙")}` },
      { role: "user", content: "C" },
      { role: "assistant", content: `c${filler("丙")}` },
      { role: "user", content: "D" },
      { role: "assistant", content: `d${filler("丁")}` },
    ];
    const handle = new LiveContextHandle({
      messages,
      compactor: new ContextCompactor(),
      effectiveWindowTokens: 100_000,
      budgetRatio: 0.85,
      session: { id: "s", turns },
      limits: { keepRecentTurns: 1, minFreedTokens: 10 },
      persistArchives: async () => {
        await new Promise((r) => setTimeout(r, 5));
      },
    });
    // 模拟模型同一步 emit 两个并行工具调用（execution.parallelTools 默认开）
    const results = await Promise.allSettled([
      handle.archiveRange({ startBlock: 0, endBlock: 1, summary: "第一批", tags: ["x"] }),
      handle.archiveRange({ startBlock: 0, endBlock: 1, summary: "第二批", tags: ["y"] }),
    ]);
    expect(results[0].status).toBe("fulfilled");
    expect(results[1].status).toBe("rejected");
    // 数据完整性：C/D 两轮必须仍在 in-flight（修复前会被过期下标 splice 删除）
    const text = JSON.stringify(messages);
    expect(text).toContain("C");
    expect(text).toContain("D");
    // 落库记录只有一条（后到者未写库）
    expect(handle.listArchives()).toHaveLength(1);
  });
});

describe("estimate · 请求口径投影（评审 R-4）", () => {
  it("自动滑窗会裁剪时，requestTokens < totalTokens 且 remaining 按 requestTokens 计", () => {
    const filler = (w: string) => `。${w.repeat(2000)}`;
    // 历史远超极小预算：compact 必然裁掉早期块
    const turns = [{ prompt: "A" }, { prompt: "B" }, { prompt: "C" }, { prompt: "D" }];
    const messages: ChatMessage[] = [
      { role: "system", content: "S" },
      { role: "user", content: "A" },
      { role: "assistant", content: `a${filler("甲")}` },
      { role: "user", content: "B" },
      { role: "assistant", content: `b${filler("乙")}` },
      { role: "user", content: "C" },
      { role: "assistant", content: `c${filler("丙")}` },
      { role: "user", content: "D" },
      { role: "assistant", content: `d${filler("丁")}` },
    ];
    // 窗口 10k → 预算 8.5k；历史约 8k+，且 preserveRecentTurns=4 保护尾部，
    // 用更小窗口确保触发裁剪
    const handle = new LiveContextHandle({
      messages,
      compactor: new ContextCompactor(),
      effectiveWindowTokens: 4_000,
      budgetRatio: 0.85,
      session: { id: "s", turns },
    });
    const est = handle.estimate();
    expect(est.totalTokens).toBeGreaterThan(est.budgetTokens);
    expect(est.requestTokens).toBeLessThan(est.totalTokens);
    expect(est.remainingTokens).toBe(est.budgetTokens - est.requestTokens);
  });

  it("无需裁剪时两口径一致（requestTokens === totalTokens）", () => {
    const est = makeHandle(sampleMessages(), { window: 100_000 }).estimate();
    expect(est.requestTokens).toBe(est.totalTokens);
  });
});
