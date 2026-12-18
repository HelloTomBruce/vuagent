/**
 * 任务计划终态兜底（ui_agent_plan）：
 * 模型收尾步忘调计划更新时，agent-loop 在终态归一 running 步骤——
 * 正常完成置 done 并即时补发计划事件 + 落库（历史恢复的计划条不再停在 running）。
 */
import { describe, it, expect } from "vitest";
import { MemoryStorageDriver } from "../src/storage/drivers/memory.driver.js";
import { WorkspaceRepository } from "../src/storage/repositories/workspace.repository.js";
import { SessionRepository } from "../src/storage/repositories/session.repository.js";
import { SettingsRepository } from "../src/storage/repositories/settings.repository.js";
import { ToolRegistry } from "../src/core/tool-registry.js";
import { ActionHub } from "../src/core/action-hub.js";
import { AgentLoop } from "../src/core/agent-loop.js";
import { ToolConfigRepository } from "../src/storage/repositories/tool-config.repository.js";
import { MockDriver } from "./helpers/mock-driver.js";
import { UIAgentPlanTool } from "../src/tools/ui/protocol-tools.js";
import type { HarnessStreamEvent } from "../src/core/types.js";

describe("任务计划终态兜底（ui_agent_plan finalize）", () => {
  async function setup() {
    const driver = new MemoryStorageDriver();
    const workspaceRepo = new WorkspaceRepository(driver);
    const sessionRepo = new SessionRepository(driver);
    const settingsRepo = new SettingsRepository(driver);
    const toolRegistry = new ToolRegistry();
    const actionHub = new ActionHub();
    const mockDriver = new MockDriver();

    const ws = await workspaceRepo.create({
      name: "Plan WS",
      rootPath: "/tmp",
      permission: "read-write",
    });
    const session = await sessionRepo.create({
      workspaceId: ws.id,
      title: "Plan Session",
    });
    await settingsRepo.createProfile({
      id: "test-model",
      name: "Test Model",
      provider: "openai",
      model: "test-mock-model",
      isDefault: true,
    });

    const loop = new AgentLoop({
      workspaceRepo,
      sessionRepo,
      settingsRepo,
      toolConfigRepo: new ToolConfigRepository(driver),
      toolRegistry,
      actionHub,
      modelDriver: mockDriver,
    });

    return { ws, session, toolRegistry, mockDriver, loop, sessionRepo };
  }

  async function collect(
    loop: AgentLoop,
    req: { workspaceId: string; sessionId: string; prompt: string }
  ): Promise<HarnessStreamEvent[]> {
    const events: HarnessStreamEvent[] = [];
    for await (const evt of loop.runTurn(req)) {
      events.push(evt);
    }
    return events;
  }

  it("收尾步停在 running：终态补发归一后的计划事件（running→done）并落库", async () => {
    const { ws, session, toolRegistry, mockDriver, loop, sessionRepo } = await setup();

    toolRegistry.register(UIAgentPlanTool);
    mockDriver.setScript({
      steps: [
        [
          {
            type: "tool_call",
            id: "call-plan",
            name: "ui_agent_plan",
            arguments: {
              title: "修复计划",
              steps: [
                { id: "s1", title: "定位问题", status: "done" },
                { id: "s2", title: "实施修复", status: "running" },
              ],
            },
          },
        ],
        // 模型直接产出最终回答——忘调最后一次计划更新（s2 停在 running）
        [{ type: "text", text: "修复完成。" }],
      ],
    });

    const events = await collect(loop, {
      workspaceId: ws.id,
      sessionId: session.id,
      prompt: "修一下",
    });

    // 终态兜底：最后一条 ui_agent_plan 事件应把 running 归一为 done
    const planEvents = events.filter((e) => e.type === "ui_agent_plan");
    expect(planEvents.length).toBeGreaterThanOrEqual(1);
    const lastPlan = planEvents[planEvents.length - 1] as Extract<
      HarnessStreamEvent,
      { type: "ui_agent_plan" }
    >;
    expect(lastPlan.steps.find((s) => s.id === "s2")?.status).toBe("done");
    expect(lastPlan.steps.find((s) => s.id === "s1")?.status).toBe("done");

    // 落库：turn.plan 携带归一化后的终态（历史恢复不再停在 running）
    const detail = await sessionRepo.get(session.id);
    const persisted = detail!.turns.at(-1)!.plan;
    expect(persisted).toBeDefined();
    expect(persisted!.title).toBe("修复计划");
    expect(persisted!.steps.find((s) => s.id === "s2")?.status).toBe("done");
  });

  it("模型已正常收尾（全部 done）：不额外补发重复计划事件，但计划仍落库", async () => {
    const { ws, session, toolRegistry, mockDriver, loop, sessionRepo } = await setup();

    toolRegistry.register(UIAgentPlanTool);
    mockDriver.setScript({
      steps: [
        [
          {
            type: "tool_call",
            id: "call-plan-2",
            name: "ui_agent_plan",
            arguments: {
              steps: [{ id: "s1", title: "唯一步骤", status: "done" }],
            },
          },
        ],
        [{ type: "text", text: "完成。" }],
      ],
    });

    const events = await collect(loop, {
      workspaceId: ws.id,
      sessionId: session.id,
      prompt: "跑一步",
    });

    // 模型正常收尾（无 running 步骤）：不补发重复计划事件（工具结果本身不产生
    // 流级 ui_agent_plan 事件，changed=false 即无兜底补发）
    const planEvents = events.filter((e) => e.type === "ui_agent_plan");
    expect(planEvents).toHaveLength(0);

    // 但计划终态仍落库（修复真实轮次刷新后计划条消失的缺口）
    const detail = await sessionRepo.get(session.id);
    const persisted = detail!.turns.at(-1)!.plan;
    expect(persisted).toBeDefined();
    expect(persisted!.steps[0]?.status).toBe("done");
    // title 缺省时回落本地化兜底标题
    expect(persisted!.title).toBeTruthy();
  });

  it("执行异常收尾：running 步骤归一为 error，不虚报完成", async () => {
    // 自定义模型驱动：首次产出计划工具调用，第二次（收到工具结果后）直接抛错
    // ——整轮走 catch 路径（error 收尾），验证计划兜底的 error 语义
    let callCount = 0;
    const failingDriver = {
      async *generateStream() {
        callCount++;
        if (callCount === 1) {
          yield {
            type: "tool_call_delta" as const,
            toolCall: { index: 0, id: "call-plan-err", name: "ui_agent_plan", argumentsDelta: JSON.stringify({
              steps: [{ id: "s1", title: "进行中步骤", status: "running" }],
            }) },
          };
          yield { type: "done" as const };
          return;
        }
        throw new Error("model stream exploded");
      },
    };

    const driver = new MemoryStorageDriver();
    const workspaceRepo = new WorkspaceRepository(driver);
    const sessionRepo = new SessionRepository(driver);
    const settingsRepo = new SettingsRepository(driver);
    const toolRegistry = new ToolRegistry();
    toolRegistry.register(UIAgentPlanTool);

    const ws = await workspaceRepo.create({
      name: "WS2",
      rootPath: "/tmp",
      permission: "read-write",
    });
    const session = await sessionRepo.create({ workspaceId: ws.id, title: "S2" });
    await settingsRepo.createProfile({
      id: "m2",
      name: "M2",
      provider: "openai",
      model: "m2",
      isDefault: true,
    });

    const loop = new AgentLoop({
      workspaceRepo,
      sessionRepo,
      settingsRepo,
      toolConfigRepo: new ToolConfigRepository(driver),
      toolRegistry,
      actionHub: new ActionHub(),
      modelDriver: failingDriver as never,
    });

    const events: HarnessStreamEvent[] = [];
    for await (const evt of loop.runTurn({
      workspaceId: ws.id,
      sessionId: session.id,
      prompt: "会失败",
    })) {
      events.push(evt);
    }

    // 整轮异常收尾：兜底将 running 归一为 error
    const planEvents = events.filter((e) => e.type === "ui_agent_plan");
    expect(planEvents.length).toBeGreaterThanOrEqual(1);
    const lastPlan = planEvents[planEvents.length - 1] as Extract<
      HarnessStreamEvent,
      { type: "ui_agent_plan" }
    >;
    expect(lastPlan.steps.find((s) => s.id === "s1")?.status).toBe("error");

    const detail = await sessionRepo.get(session.id);
    const persisted = detail!.turns.at(-1)!.plan;
    expect(persisted).toBeDefined();
    expect(persisted!.steps[0]?.status).toBe("error");
  });
});

describe("length 截断诚实标记（finish_reason=length）", () => {
  it("模型输出因 max_tokens 截断：finishReason=truncated + 正文追加截断说明（不静默标 natural）", async () => {
    const driver = new MemoryStorageDriver();
    const workspaceRepo = new WorkspaceRepository(driver);
    const sessionRepo = new SessionRepository(driver);
    const settingsRepo = new SettingsRepository(driver);
    const ws = await workspaceRepo.create({ name: "ws", rootPath: "/tmp", permission: "read-write" });
    const session = await sessionRepo.create({ workspaceId: ws.id, title: "s" });
    await settingsRepo.createProfile({ id: "m", name: "M", provider: "openai", model: "m", isDefault: true });

    // 模型输出两句后以 finish_reason=length 结束（max_tokens/思考预算耗尽的典型形态）
    const lengthDriver = {
      async *generateStream() {
        yield { type: "text_delta" as const, text: "好的，我先看一下。" };
        yield { type: "done" as const, finish: "length" };
      },
    };
    const loop = new AgentLoop({
      workspaceRepo,
      sessionRepo,
      settingsRepo,
      toolConfigRepo: new ToolConfigRepository(driver),
      toolRegistry: new ToolRegistry(),
      actionHub: new ActionHub(),
      modelDriver: lengthDriver as never,
    });

    const events: HarnessStreamEvent[] = [];
    for await (const evt of loop.runTurn({ workspaceId: ws.id, sessionId: session.id, prompt: "执行长任务" })) {
      events.push(evt);
    }

    // 正文追加截断说明（用户可见、可操作）
    const detail = await sessionRepo.get(session.id);
    const turn = detail!.turns.at(-1)!;
    expect(turn.finishReason).toBe("truncated");
    expect(turn.content).toContain("max_tokens");
    // 轨迹含截断告警
    const trajTitles = (turn.telemetry?.events ?? []).map((e: { title?: string }) => e.title ?? "");
    expect(trajTitles.some((title) => title.includes("截断"))).toBe(true);
    // finish 事件照常到达（前端正常收尾）
    expect(events.some((e) => e.type === "turn_end")).toBe(true);
  });

  it("正常 stop 结束：finishReason 仍为 natural，无截断说明", async () => {
    const driver = new MemoryStorageDriver();
    const workspaceRepo = new WorkspaceRepository(driver);
    const sessionRepo = new SessionRepository(driver);
    const settingsRepo = new SettingsRepository(driver);
    const ws = await workspaceRepo.create({ name: "ws", rootPath: "/tmp", permission: "read-write" });
    const session = await sessionRepo.create({ workspaceId: ws.id, title: "s" });
    await settingsRepo.createProfile({ id: "m", name: "M", provider: "openai", model: "m", isDefault: true });

    const stopDriver = {
      async *generateStream() {
        yield { type: "text_delta" as const, text: "任务完成。" };
        yield { type: "done" as const, finish: "stop" };
      },
    };
    const loop = new AgentLoop({
      workspaceRepo,
      sessionRepo,
      settingsRepo,
      toolConfigRepo: new ToolConfigRepository(driver),
      toolRegistry: new ToolRegistry(),
      actionHub: new ActionHub(),
      modelDriver: stopDriver as never,
    });

    for await (const _evt of loop.runTurn({ workspaceId: ws.id, sessionId: session.id, prompt: "hi" })) {
      // drain
    }

    const detail = await sessionRepo.get(session.id);
    const turn = detail!.turns.at(-1)!;
    expect(turn.finishReason).toBe("natural");
    expect(turn.content).not.toContain("max_tokens");
  });

  it("SSE 静默断流（finish=eof）：finishReason=truncated + 断流说明（不与正常完成混淆）", async () => {
    const driver = new MemoryStorageDriver();
    const workspaceRepo = new WorkspaceRepository(driver);
    const sessionRepo = new SessionRepository(driver);
    const settingsRepo = new SettingsRepository(driver);
    const ws = await workspaceRepo.create({ name: "ws", rootPath: "/tmp", permission: "read-write" });
    const session = await sessionRepo.create({ workspaceId: ws.id, title: "s" });
    await settingsRepo.createProfile({ id: "m", name: "M", provider: "openai", model: "m", isDefault: true });

    // 代理/网关掐断长响应的典型形态：流直接关闭，无 [DONE] 无 finish_reason
    const eofDriver = {
      async *generateStream() {
        yield { type: "text_delta" as const, text: "部分输出" };
        yield { type: "done" as const, finish: "eof" };
      },
    };
    const loop = new AgentLoop({
      workspaceRepo,
      sessionRepo,
      settingsRepo,
      toolConfigRepo: new ToolConfigRepository(driver),
      toolRegistry: new ToolRegistry(),
      actionHub: new ActionHub(),
      modelDriver: eofDriver as never,
    });

    await (async () => {
      for await (const _ of loop.runTurn({ workspaceId: ws.id, sessionId: session.id, prompt: "长任务" })) {
        // drain
      }
    })();

    const detail = await sessionRepo.get(session.id);
    const turn = detail!.turns.at(-1)!;
    expect(turn.finishReason).toBe("truncated");
    expect(turn.content).toContain("意外中断");
    const trajTitles = (turn.telemetry?.events ?? []).map((e: { title?: string }) => e.title ?? "");
    expect(trajTitles.some((title) => title.includes("意外中断"))).toBe(true);
  });
});
