/**
 * 上下文审视面（Context Inspector，TASK-116）回归：
 * - 纯组装层：分组/计数口径/未注入块解释/指路信息不重复计数；
 * - HTTP 层：GET /api/sessions/:id/context 与明细端点（系统提示块 / 历史块 / 工具 schema / 越界）。
 *
 * 设计：docs/design/console-context-inspector.md
 */
import { describe, it, expect } from "vitest";
import { ContextCompactor, type ChatMessage } from "../src/core/context-compactor.js";
import { buildSessionContextSnapshot } from "../src/core/context-inspector.js";
import { listTurnBlocks } from "../src/core/context-blocks.js";
import { createHarnessServer } from "../src/server.js";
import { MockDriver } from "./helpers/mock-driver.js";
import type { PromptBlock } from "../src/core/system-prompt.js";

const compactor = new ContextCompactor();

const blocks: PromptBlock[] = [
  { id: "identity", label: "身份与角色", source: "builtin", text: "你是一个基于标准 Harness 运行的高级智能体助手。" },
  { id: "skills", label: "可用技能", source: "builtin", text: "", omittedReason: "empty" },
  { id: "custom-instructions", label: "用户自定义指令", source: "user", text: "", omittedReason: "config-off" },
];

const messages: ChatMessage[] = [
  { role: "system", content: "你是一个基于标准 Harness 运行的高级智能体助手。" },
  { role: "user", content: "把发布冒烟拆成独立工作流" },
  { role: "assistant", content: "先定位 validate 阶段语义" },
  { role: "user", content: "继续" },
  { role: "assistant", content: "已完成" },
];

function build(overrides: Partial<Parameters<typeof buildSessionContextSnapshot>[0]> = {}) {
  return buildSessionContextSnapshot({
    sessionId: "sess-1",
    messages,
    samplingStep: 3,
    running: false,
    capacity: 128_000,
    budget: 121_600,
    promptBlocks: blocks,
    sentTools: [
      { name: "bash_run", tokens: 300 },
      { name: "fs_read", tokens: 120 },
    ],
    toolDefinitionTokens: 440,
    deferredTools: [{ name: "web_search", tokens: 180 }],
    turnPrompts: ["把发布冒烟拆成独立工作流", "继续"],
    archives: [],
    compactedTurnCount: 0,
    compactor,
    now: 1_700_000_000_000,
    ...overrides,
  } as Parameters<typeof buildSessionContextSnapshot>[0]);
}

describe("buildSessionContextSnapshot：分组与计数口径", () => {
  it("四个分组固定顺序，系统块含未注入行（enabled=false / counted=false）", () => {
    const snap = build();
    expect(snap.groups.map((g) => g.id)).toEqual(["system", "tools", "history", "extras"]);

    const system = snap.groups[0];
    expect(system.tokens).toBe(
      system.items.filter((i) => i.counted).reduce((acc, i) => acc + i.tokens, 0)
    );
    const omitted = system.items.find((i) => i.id === "system:skills")!;
    expect(omitted.tokens).toBe(0);
    expect(omitted.enabled).toBe(false);
    expect(omitted.counted).toBe(false);
    expect(omitted.preview).toContain("依赖为空");

    const disabled = system.items.find((i) => i.id === "system:custom-instructions")!;
    expect(disabled.preview).toContain("配置已关闭");
    expect(disabled.flags).toContain("user");
  });

  it("延迟工具只作指路信息：不计入工具组合计", () => {
    const snap = build();
    const tools = snap.groups[1];
    expect(tools.tokens).toBe(420); // 300 + 120
    const deferred = tools.items.find((i) => i.id === "tool:web_search")!;
    expect(deferred.counted).toBe(false);
    expect(deferred.flags).toContain("deferred");
  });

  it("历史块与模型 context_status 同源：块数/形态/锚定", () => {
    const snap = build();
    const history = snap.groups[2];
    expect(history.items).toHaveLength(2);
    expect(history.items[0].label).toBe("第 1 轮");
    expect(history.items[0].preview).toContain("user→assistant");
    expect(history.items[1].turnIndex).toBe(1);
  });

  it("used 优先采用服务端上报值，缺失时回落估算", () => {
    const reported = build({ lastReportedContextTokens: 12_345 });
    expect(reported.used).toBe(12_345);
    expect(reported.usedSource).toBe("reported");
    expect(reported.remaining).toBe(121_600 - 12_345);

    const estimated = build();
    expect(estimated.usedSource).toBe("estimate");
    expect(estimated.used).toBe(estimated.parts.reduce((acc, p) => acc + p.tokens, 0));
  });

  it("系统提示口径漂移：快照注入与当前配置显著不一致时报出（不掩盖差异）", () => {
    // 快照里的 system 消息远大于当前配置的块合计 → 说明配置/版本已变
    const drifted: ChatMessage[] = [
      { role: "system", content: `## 旧版系统提示\n${"历史遗留指令。".repeat(400)}` },
      { role: "user", content: "继续" },
      { role: "assistant", content: "好" },
    ];
    const snap = build({ messages: drifted });
    expect(snap.systemDrift).toBeDefined();
    expect(snap.systemDrift!.diverged).toBe(true);
    expect(snap.systemDrift!.snapshotTokens).toBeGreaterThan(snap.systemDrift!.assembledTokens);
  });

  it("口径一致时不报漂移（避免噪声告警）", () => {
    const snap = build();
    expect(snap.systemDrift).toBeUndefined();
  });

  it("无快照 → reason=no_history 且不伪造分组", () => {
    const snap = build({ messages: null });
    expect(snap.reason).toBe("no_history");
    expect(snap.groups).toEqual([]);
    expect(snap.parts).toEqual([]);
  });

  it("图片与归档为指路信息（counted=false，不重复计入水位）", () => {
    const withImage: ChatMessage[] = [
      { role: "user", content: [{ type: "text", text: "这张图里有什么" }, { type: "image_url", image_url: { url: "data:image/png;base64,AAA" } }] },
      { role: "assistant", content: "一只猫" },
    ];
    const snap = build({
      messages: withImage,
      archives: [
        {
          id: "arc-1",
          fromTurn: 0,
          toTurn: 0,
          summary: "重构 auth 的早期轮次",
          tags: ["auth"],
          originalMessages: [],
          beforeTokens: 1000,
          afterTokens: 200,
          createdAt: 1,
        },
      ],
      compactedTurnCount: 2,
    });
    const extras = snap.groups[3];
    const image = extras.items.find((i) => i.flags?.includes("image"))!;
    expect(image.counted).toBe(false);
    const archive = extras.items.find((i) => i.flags?.includes("archived"))!;
    expect(archive.counted).toBe(false);
    expect(extras.tokens).toBe(0);
    expect(extras.items.some((i) => i.id === "extras:compaction")).toBe(true);
  });
});

describe("listTurnBlocks：块划分与锚定（与 context_status 同源）", () => {
  const estimateTokens = (msgs: ChatMessage[]) => compactor.estimateTokens(msgs);

  it("按 user 消息切块，形状摘要与预览齐备", () => {
    const blocksOut = listTurnBlocks(messages, {
      turnPrompts: ["把发布冒烟拆成独立工作流", "继续"],
      estimateTokens,
    });
    expect(blocksOut).toHaveLength(2);
    expect(blocksOut[0].roles).toContain("assistant");
    expect(blocksOut[0].preview.length).toBeGreaterThan(0);
    expect(blocksOut[0].anchorable).toBe(true);
    expect(blocksOut[0].turnIndex).toBe(0);
  });

  it("无 turns 信息时回落保守启发式（斜杠注入不可锚定）", () => {
    const slash: ChatMessage[] = [
      { role: "user", content: "用户通过 /review 调用了技能「review」" },
      { role: "assistant", content: "好的" },
    ];
    const out = listTurnBlocks(slash, { estimateTokens });
    expect(out).toHaveLength(1);
    expect(out[0].anchorable).toBe(false);
    expect(out[0].turnIndex).toBe(-1);
  });
});

describe("GET /api/sessions/:id/context（端到端）", () => {
  async function setup(runTurn: boolean) {
    const modelDriver = new MockDriver();
    const harness = createHarnessServer({ dbPath: ":memory:", modelDriver });
    const { app } = harness;
    const wsRes = await app.request("/api/workspaces", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "WS", rootPath: "/tmp/ws", permission: "read-write" }),
    });
    const ws = (await wsRes.json()) as { id: string };
    const sessRes = await app.request("/api/sessions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workspaceId: ws.id, title: "上下文审视" }),
    });
    const session = (await sessRes.json()) as { id: string };

    if (runTurn) {
      modelDriver.setScript({
        steps: [[{ type: "text", text: "把发布冒烟拆成独立工作流：先定位 validate 阶段。" }]],
      });
      const chatRes = await app.request("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: session.id, workspaceId: ws.id, prompt: "把发布冒烟拆成独立工作流" }),
      });
      expect(chatRes.status).toBe(200);
      await chatRes.text();
    }
    return { app, ws, session, modelDriver };
  }

  it("跑过一轮：快照含分段/分组/预算，系统提示块可见", async () => {
    const { app, session } = await setup(true);
    const res = await app.request(`/api/sessions/${session.id}/context`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;

    expect(body.sessionId).toBe(session.id);
    expect(body.capacity).toBeGreaterThan(8000);
    expect(body.budget).toBeGreaterThan(0);
    expect(body.budget).toBeLessThanOrEqual(body.capacity);
    expect(body.parts.length).toBeGreaterThan(0);
    expect(body.groups.map((g: { id: string }) => g.id)).toEqual(["system", "tools", "history", "extras"]);

    const identity = body.groups[0].items.find((i: { id: string }) => i.id === "system:identity");
    expect(identity.label).toBe("身份与角色");
    expect(identity.tokens).toBeGreaterThan(0);

    // MockDriver 上报 prompt 50 + completion 30 → 上报口径优先
    expect(body.usedSource).toBe("reported");
    expect(body.used).toBe(80);
    expect(body.samplingStep).toBeGreaterThanOrEqual(1);

    const history = body.groups[2].items;
    expect(history.length).toBe(1);
    expect(history[0].label).toBe("第 1 轮");
  });

  it("模式禁用集与技能引用面进入审视面：被模式禁用的工具不出现在工具分组", async () => {
    const modelDriver = new MockDriver();
    const harness = createHarnessServer({ dbPath: ":memory:", modelDriver });
    const { app } = harness;
    const ws = (await (
      await app.request("/api/workspaces", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "WS", rootPath: "/tmp/ws", permission: "read-write" }),
      })
    ).json()) as { id: string };
    const mode = (await (
      await app.request("/api/modes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "只留 bash 的模式",
          mcpToolRefs: true,
          tools: { enabled: ["bash_run"] },
          skills: { enabled: [] },
        }),
      })
    ).json()) as { id: string };
    const session = (await (
      await app.request("/api/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceId: ws.id, title: "模式审视", modeId: mode.id }),
      })
    ).json()) as { id: string };

    modelDriver.setScript({
      steps: [[{ type: "text", text: "收到" }]],
    });
    const chatRes = await app.request("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId: session.id, workspaceId: ws.id, prompt: "你好" }),
    });
    expect(chatRes.status).toBe(200);
    await chatRes.text();

    const res = await app.request(`/api/sessions/${session.id}/context`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    const toolIds = (body.groups[1].items as Array<{ id: string }>).map((i) => i.id);
    expect(toolIds).toContain("tool:bash_run");
    expect(toolIds).not.toContain("tool:fs_read");
  });

  it("未跑过的会话：no_history 空态（不伪造分组）", async () => {
    const { app, session } = await setup(false);
    const res = await app.request(`/api/sessions/${session.id}/context`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(body.reason).toBe("no_history");
    expect(body.groups).toEqual([]);
  });

  it("明细：系统提示块返回原文，历史块返回该轮消息，工具返回 schema", async () => {
    const { app, session } = await setup(true);

    const sys = await app.request(`/api/sessions/${session.id}/context/items/system:identity`);
    expect(sys.status).toBe(200);
    const sysBody = (await sys.json()) as Record<string, any>;
    expect(sysBody.text).toContain("高级智能体助手");
    expect(sysBody.enabled).toBe(true);

    const hist = await app.request(`/api/sessions/${session.id}/context/items/history:0`);
    expect(hist.status).toBe(200);
    const histBody = (await hist.json()) as Record<string, any>;
    expect(histBody.text).toContain("把发布冒烟拆成独立工作流");
    expect(histBody.text).toContain("[user]");

    const tool = await app.request(`/api/sessions/${session.id}/context/items/tool:bash_run`);
    expect(tool.status).toBe(200);
    const toolBody = (await tool.json()) as Record<string, any>;
    expect(toolBody.sent).toBe(true);
    expect(typeof toolBody.text).toBe("string");
    expect(toolBody.text.length).toBeGreaterThan(0);
  });

  it("完整系统提示端点：与块 join 一致（复制入口的单一取数口）", async () => {
    const { app, session } = await setup(true);
    const res = await app.request(`/api/sessions/${session.id}/context/system-prompt`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(body.text).toContain("高级智能体助手");
    expect(body.text).toContain("## 操作纪律");
    expect(body.tokens).toBeGreaterThan(0);
    expect(body.blocks).toBeGreaterThan(1);
  });

  it("未知明细 id → 404 ITEM_NOT_FOUND", async () => {
    const { app, session } = await setup(true);
    const res = await app.request(`/api/sessions/${session.id}/context/items/nope:1`);
    expect(res.status).toBe(404);
    const body = (await res.json()) as Record<string, any>;
    expect(body.code).toBe("ITEM_NOT_FOUND");
  });

  it("未知会话 → 404", async () => {
    const { app } = await setup(false);
    const res = await app.request(`/api/sessions/does-not-exist/context`);
    expect(res.status).toBe(404);
  });
});
