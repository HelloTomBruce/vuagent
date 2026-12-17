/**
 * TASK-101：partial JSON 修复可观测 + 协议版本协商 + mid-turn resume（v0.14 转正）
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { Type } from "@sinclair/typebox";
import { createHarnessServer } from "../src/server.js";
import { MemoryStorageDriver } from "../src/storage/drivers/memory.driver.js";
import { WorkspaceRepository } from "../src/storage/repositories/workspace.repository.js";
import { SessionRepository } from "../src/storage/repositories/session.repository.js";
import { SettingsRepository } from "../src/storage/repositories/settings.repository.js";
import { ToolConfigRepository } from "../src/storage/repositories/tool-config.repository.js";
import { ToolRegistry } from "../src/core/tool-registry.js";
import { ActionHub } from "../src/core/action-hub.js";
import { AgentLoop } from "../src/core/agent-loop.js";
import { OpsReporter } from "../src/core/ops-reporter.js";
import { MockDriver } from "./helpers/mock-driver.js";
import type { WorkspaceEntity } from "../src/storage/interfaces.js";
import type { HarnessOpsEvent } from "../src/core/event-sink.js";

const LOCAL_ORIGIN = "http://localhost:5173";
const H = { "Content-Type": "application/json", Origin: LOCAL_ORIGIN };

describe("协议版本协商（TASK-101）", () => {
  it("显式头一致（x-vuagent-protocol-version: 1）→ 正常 SSE", async () => {
    const { app } = createHarnessServer({ dbPath: ":memory:" });
    const res = await app.request("/api/sessions/none/stream", {
      headers: { Origin: LOCAL_ORIGIN, "x-vuagent-protocol-version": "1" },
    });
    expect(res.status).toBe(200);
  });

  it("显式头不兼容（v2）→ 426 + supported 清单", async () => {
    const { app } = createHarnessServer({ dbPath: ":memory:" });
    const res = await app.request("/api/chat", {
      method: "POST",
      headers: { ...H, "x-vuagent-protocol-version": "2" },
      body: JSON.stringify({ prompt: "hi" }),
    });
    expect(res.status).toBe(426);
    const json = (await res.json()) as { code: string; supported: string[] };
    expect(json.code).toBe("PROTOCOL_VERSION_MISMATCH");
    expect(json.supported).toEqual(["1"]);
  });

  it("未携带头（旧客户端）→ 放行（兼容语义不变）", async () => {
    const { app } = createHarnessServer({ dbPath: ":memory:" });
    const res = await app.request("/api/chat", { method: "POST", headers: H, body: JSON.stringify({ prompt: "" }) });
    expect(res.status).not.toBe(426);
  });
});

describe("OpsReporter 新事件（TASK-101）", () => {
  function capture(): { ops: OpsReporter; events: HarnessOpsEvent[] } {
    const events: HarnessOpsEvent[] = [];
    const ops = new OpsReporter({ emit: (e) => events.push(e) }, { sessionId: "s", turnId: "t" });
    return { ops, events };
  }

  it("partialRepair 发 warn + MODEL_PARTIAL_REPAIR", () => {
    const { ops, events } = capture();
    ops.partialRepair("fs_edit");
    const ev = events[0] as { type: string; code: string; detail: string };
    expect(ev.type).toBe("warn");
    expect(ev.code).toBe("MODEL_PARTIAL_REPAIR");
    expect(ev.detail).toContain("fs_edit");
  });

  it("turnResumed 发 info + TURN_RESUMED（含 checkpoint id）", () => {
    const { ops, events } = capture();
    ops.turnResumed("cp-42");
    const ev = events[0] as { type: string; code: string; detail: string };
    expect(ev.type).toBe("info");
    expect(ev.code).toBe("TURN_RESUMED");
    expect(ev.detail).toContain("cp-42");
  });
});

describe("mid-turn resume 转正（TASK-101，v0.14）", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function setupWithCheckpoint() {
    const driver = new MemoryStorageDriver();
    const workspaceRepo = new WorkspaceRepository(driver);
    const sessionRepo = new SessionRepository(driver);
    const settingsRepo = new SettingsRepository(driver);
    const ws: WorkspaceEntity = await workspaceRepo.create({
      name: "w",
      rootPath: "/tmp",
      permission: "read-write",
    });
    const session = await sessionRepo.create({ workspaceId: ws.id, permission: "auto" });
    const mockDriver = new MockDriver();
    mockDriver.setScript({ steps: [[{ type: "text", text: "resumed-ok" }]] });
    const captured: HarnessOpsEvent[] = [];
    const toolRegistry = new ToolRegistry();
    const loop = new AgentLoop({
      workspaceRepo,
      sessionRepo,
      settingsRepo,
      toolConfigRepo: new ToolConfigRepository(driver),
      toolRegistry,
      actionHub: new ActionHub(),
      modelDriver: mockDriver,
      eventSink: { emit: (e) => captured.push(e) },
    });
    // 注入历史 checkpoint（含快照：普通轮次 + 一个可豁免重放的工具调用配对）
    await sessionRepo.appendTurn(session.id, {
      id: "turn-dead",
      sessionId: session.id,
      prompt: "old",
      content: "中断前的部分输出",
      status: "error",
      errorMessage: "process_restart",
      stepCount: 1,
      checkpoints: [
        {
          id: "cp-resume-target",
          turnId: "turn-dead",
          stepIndex: 1,
          messagesSnapshot: [
            { role: "system", content: "旧静态系统提示" },
            { role: "system", content: "## 当前运行时状态\n- 当前时间: 2000-01-01" },
            { role: "user", content: "old prompt" },
            {
              role: "assistant",
              tool_calls: [
                {
                  id: "call-snap-1",
                  type: "function",
                  function: { name: "probe_read", arguments: '{"path":"x.txt"}' },
                },
              ],
            },
            { role: "tool", tool_call_id: "call-snap-1", content: "snapshot original result" },
            { role: "assistant", content: "old partial answer" },
          ],
          snapshotAt: Date.now(),
        },
      ],
      cards: [],
      createdAt: 1,
      completedAt: 2,
    } as never);
    return { loop, sessionRepo, session, ws, captured, toolRegistry, mockDriver };
  }

  it("显式 checkpoint → 快照重建续跑：TURN_RESUMED 归因 + turn_start.resumed 字段 + 诚实注释注入", async () => {
    const { loop, session, captured } = await setupWithCheckpoint();
    const events: unknown[] = [];
    for await (const evt of loop.runTurn({
      sessionId: session.id,
      workspaceId: session.workspaceId,
      prompt: "继续完成",
      resumeFromCheckpointId: "cp-resume-target",
    })) {
      events.push(evt);
      void evt;
    }
    // ops 台账归因（含 checkpoint id）
    const resumed = captured.find((e) => (e as { code?: string }).code === "TURN_RESUMED") as {
      detail?: string;
    } | undefined;
    expect(resumed).toBeTruthy();
    expect(resumed?.detail).toContain("cp-resume-target");
    // turn_start 归因字段（前端徽标数据源）
    const turnStart = events.find((e) => (e as { type?: string }).type === "turn_start") as {
      resumed?: boolean;
      resumedCheckpointId?: string;
    };
    expect(turnStart.resumed).toBe(true);
    expect(turnStart.resumedCheckpointId).toBe("cp-resume-target");
    // 常规轮（无 resume）turn_start 不携带归因字段
    const plain: unknown[] = [];
    for await (const evt of loop.runTurn({
      sessionId: session.id,
      workspaceId: session.workspaceId,
      prompt: "普通轮",
    })) {
      plain.push(evt);
    }
    const plainStart = plain.find((e) => (e as { type?: string }).type === "turn_start") as {
      resumed?: boolean;
      resumedCheckpointId?: string;
    };
    expect(plainStart.resumed).toBeUndefined();
    expect(plainStart.resumedCheckpointId).toBeUndefined();
  });

  it("续跑过滤快照内旧 system 消息：仅保留本轮新静态提示与新运行时快照（评审回归）", async () => {
    const { loop, session, mockDriver } = await setupWithCheckpoint();
    let capturedMessages: Array<{ role: string; content?: unknown }> = [];
    const original = mockDriver.generateStream.bind(mockDriver);
    vi.spyOn(mockDriver, "generateStream").mockImplementation((req) => {
      capturedMessages = req.messages as Array<{ role: string; content?: unknown }>;
      return original(req);
    });

    for await (const _evt of loop.runTurn({
      sessionId: session.id,
      workspaceId: session.workspaceId,
      prompt: "继续完成",
      resumeFromCheckpointId: "cp-resume-target",
    })) void _evt;

    const systemMsgs = capturedMessages.filter((m) => m.role === "system");
    // 静态 system + 本轮运行时快照 + 续跑诚实注释 = 3 条，绝无旧快照的 2000-01-01
    expect(systemMsgs).toHaveLength(3);
    expect(JSON.stringify(systemMsgs)).not.toContain("2000-01-01");
    expect(JSON.stringify(systemMsgs)).not.toContain("旧静态系统提示");
    expect(capturedMessages.some((m) => m.role === "user" && m.content === "old prompt")).toBe(true);
  });

  it("不携带 resumeFromCheckpointId → 常规口径（无 TURN_RESUMED，行为不变）", async () => {
    const { loop, session, captured } = await setupWithCheckpoint();
    for await (const _evt of loop.runTurn({
      sessionId: session.id,
      workspaceId: session.workspaceId,
      prompt: "继续完成",
    })) {
      void _evt;
    }
    expect(captured.find((e) => (e as { code?: string }).code === "TURN_RESUMED")).toBeUndefined();
  });

  it("checkpoint 不存在 → 回落常规口径（不报错）", async () => {
    const { loop, session, captured } = await setupWithCheckpoint();
    for await (const _evt of loop.runTurn({
      sessionId: session.id,
      workspaceId: session.workspaceId,
      prompt: "继续完成",
      resumeFromCheckpointId: "cp-not-exist",
    })) {
      void _evt;
    }
    expect(captured.find((e) => (e as { code?: string }).code === "TURN_RESUMED")).toBeUndefined();
  });

  it("豁免清单重放：续跑中重发快照内一致调用 → 回放原值，不触发执行器", async () => {
    const { loop, session, toolRegistry, mockDriver } = await setupWithCheckpoint();
    let executed = 0;
    toolRegistry.register({
      name: "probe_read",
      description: "只读探测（测试）",
      parameters: Type.Object({ path: Type.String() }),
      execute: async (ctx) => {
        executed += 1;
        return { path: ctx.args.path, fresh: true };
      },
    });
    // 步骤 1：模型重发与快照一致的调用；步骤 2：文本收尾
    mockDriver.setScript({
      steps: [
        [
          {
            type: "tool_call",
            id: "call-new-1",
            name: "probe_read",
            arguments: { path: "x.txt" },
          },
        ],
        [{ type: "text", text: "done" }],
      ],
    });
    const events: unknown[] = [];
    for await (const evt of loop.runTurn({
      sessionId: session.id,
      workspaceId: session.workspaceId,
      prompt: "继续完成",
      resumeFromCheckpointId: "cp-resume-target",
      resumeSideEffectFreeTools: ["probe_read"],
    })) {
      events.push(evt);
      void evt;
    }
    // 执行器零触发（重放短路），结果 = 快照原值
    expect(executed).toBe(0);
    const resultEvt = events.find(
      (e) => (e as { type?: string }).type === "tool_call_result" && (e as { toolCallId?: string }).toolCallId === "call-new-1"
    ) as { status?: string; data?: unknown };
    expect(resultEvt?.status).toBe("done");
    expect(resultEvt?.data).toBe("snapshot original result");
  });

  it("清单外工具不进重放表：同参重发真实执行", async () => {
    const { loop, session, toolRegistry, mockDriver } = await setupWithCheckpoint();
    let executed = 0;
    toolRegistry.register({
      name: "probe_read",
      description: "只读探测（测试）",
      parameters: Type.Object({ path: Type.String() }),
      execute: async (ctx) => {
        executed += 1;
        return { path: ctx.args.path, fresh: true };
      },
    });
    mockDriver.setScript({
      steps: [
        [
          {
            type: "tool_call",
            id: "call-new-2",
            name: "probe_read",
            arguments: { path: "x.txt" },
          },
        ],
        [{ type: "text", text: "done" }],
      ],
    });
    for await (const evt of loop.runTurn({
      sessionId: session.id,
      workspaceId: session.workspaceId,
      prompt: "继续完成",
      resumeFromCheckpointId: "cp-resume-target",
      // 未声明豁免：保守默认 = 真实重发
    })) {
      void evt;
    }
    expect(executed).toBe(1);
  });
});
