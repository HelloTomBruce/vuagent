import { describe, it, expect } from "vitest";
import { Type } from "@sinclair/typebox";
import { MemoryStorageDriver } from "../src/storage/drivers/memory.driver.js";
import { WorkspaceRepository } from "../src/storage/repositories/workspace.repository.js";
import { SessionRepository } from "../src/storage/repositories/session.repository.js";
import { SettingsRepository } from "../src/storage/repositories/settings.repository.js";
import { ToolRegistry } from "../src/core/tool-registry.js";
import { ActionHub } from "../src/core/action-hub.js";
import { AgentLoop } from "../src/core/agent-loop.js";
import { ToolConfigRepository } from "../src/storage/repositories/tool-config.repository.js";
import { MockDriver } from "./helpers/mock-driver.js";
import { FinishTaskTool } from "../src/tools/system/finish-task-tool.js";
import { UIAgentPlanTool } from "../src/tools/ui/protocol-tools.js";
import type { HarnessStreamEvent } from "../src/core/types.js";

/**
 * 任务计划面板刷新回退复现（用户报告：实时面板全 done → 刷新后部分 pending）。
 * 三种收尾剧本 → 断言 TurnEntity.plan（水合数据源）：
 *   A) 同步收尾：ui_agent_plan(全 done) 与 finish_task 同步
 *   B) 更新纪律正态：部分态 → 全 done + finish_task
 *   C) 漏更新收尾：部分态后直接 finish_task（终态归一兜底）
 */

const planStep = (id: string, status: string) => ({ id, title: id, status });

describe("计划面板刷新回退复现", () => {
  async function setup() {
    const driver = new MemoryStorageDriver();
    const workspaceRepo = new WorkspaceRepository(driver);
    const sessionRepo = new SessionRepository(driver);
    const settingsRepo = new SettingsRepository(driver);
    const toolRegistry = new ToolRegistry();
    const actionHub = new ActionHub();
    const mockDriver = new MockDriver();
    const ws = await workspaceRepo.create({
      name: "plan-ws",
      rootPath: "/tmp",
      permission: "read-write",
    });
    const session = await sessionRepo.create({ workspaceId: ws.id, title: "plan-session" });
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
    toolRegistry.register({
      name: "echo",
      description: "回声",
      parameters: Type.Object({}),
      riskLevel: "low",
      requiresApproval: false,
      execute: async () => ({ ok: true }),
    });
    toolRegistry.register(FinishTaskTool);
    toolRegistry.register(UIAgentPlanTool);
    return { ws, session, mockDriver, loop, sessionRepo, toolRegistry };
  }

  const planCall = (id: string, statuses: string[]) => ({
    type: "tool_call" as const,
    id,
    name: "ui_agent_plan",
    arguments: {
      title: "任务计划",
      steps: statuses.map((st, i) => planStep(`s${i + 1}`, st)),
    },
  });
  const finishCall = (id: string) => ({
    type: "tool_call" as const,
    id,
    name: "finish_task",
    arguments: { summary: "完成" },
  });

  async function runTurn(sessionId: string, wsId: string, loop: AgentLoop) {
    const events: HarnessStreamEvent[] = [];
    for await (const evt of loop.runTurn({
      workspaceId: wsId,
      sessionId,
      prompt: "执行计划",
      maxSteps: 10,
    } as Parameters<AgentLoop["runTurn"]>[0])) {
      events.push(evt);
    }
    return events;
  }

  it("A) 同步收尾：plan 全 done 与 finish_task 同步 → 终态行全 done", async () => {
    const { ws, session, mockDriver, loop, sessionRepo } = await setup();
    mockDriver.setScript({
      steps: [[planCall("c1", ["done", "done", "done"]), { ...finishCall("c2"), index: 1 }]],
    });
    await runTurn(session.id, ws.id, loop);
    const lastTurn = (await sessionRepo.get(session.id))?.turns.slice(-1)[0];
    expect(lastTurn?.plan?.steps.every((s) => s.status === "done")).toBe(true);
  });

  it("B) 更新纪律正态：部分态 → 全 done + finish_task → 终态行全 done", async () => {
    const { ws, session, mockDriver, loop, sessionRepo } = await setup();
    mockDriver.setScript({
      steps: [
        [planCall("c1", ["done", "running", "pending"])],
        [planCall("c2", ["done", "done", "done"]), { ...finishCall("c3"), index: 1 }],
      ],
    });
    await runTurn(session.id, ws.id, loop);
    const lastTurn = (await sessionRepo.get(session.id))?.turns.slice(-1)[0];
    expect(lastTurn?.plan?.steps.every((s) => s.status === "done")).toBe(true);
  });

  it("C) 漏更新收尾：running 归一 done、pending 如实保留（设计意图）", async () => {
    const { ws, session, mockDriver, loop, sessionRepo } = await setup();
    mockDriver.setScript({
      steps: [[planCall("c1", ["done", "running", "pending"]), { ...finishCall("c2"), index: 1 }]],
    });
    await runTurn(session.id, ws.id, loop);
    const lastTurn = (await sessionRepo.get(session.id))?.turns.slice(-1)[0];
    expect(lastTurn?.plan?.steps.map((s) => s.status)).toEqual(["done", "done", "pending"]);
  });

  it("D) 被禁用的 plan 调用不镜像：未执行的声明不污染落库（premirror 守卫）", async () => {
    const { ws, session, mockDriver, loop, sessionRepo, toolRegistry } = await setup();
    // 轮中实时禁用 ui_agent_plan（turnDisabledNames 路径）——调用会早败，
    // premirror 不得把「未执行的计划声明」写进终态行
    mockDriver.setScript({
      steps: [
        [planCall("c1", ["done", "running", "pending"]), { ...finishCall("c2"), index: 1 }],
      ],
    });
    const origGet = toolRegistry.get.bind(toolRegistry);
    toolRegistry.get = ((name: string) =>
      name === "ui_agent_plan" ? undefined : origGet(name)) as typeof toolRegistry.get;

    await runTurn(session.id, ws.id, loop);
    const lastTurn = (await sessionRepo.get(session.id))?.turns.slice(-1)[0];
    // 未注册/被禁用的 plan 调用不产生 latestPlan → 终态行无 plan（而非错误的中间态）
    expect(lastTurn?.plan).toBeUndefined();
  });

  it("E) schema 非法的 plan 调用不镜像：validateParams 早败的垃圾声明不落库", async () => {
    const { ws, session, mockDriver, loop, sessionRepo } = await setup();
    mockDriver.setScript({
      steps: [
        [
          {
            type: "tool_call",
            id: "c1",
            name: "ui_agent_plan",
            arguments: {
              title: "任务计划",
              // status 枚举非法（"don"）——validateParams 早败，工具不执行
              steps: [
                { id: "s1", title: "s1", status: "done" },
                { id: "s2", title: "s2", status: "don" },
              ],
            },
          },
          { ...finishCall("c2"), index: 1 },
        ],
      ],
    });
    await runTurn(session.id, ws.id, loop);
    const lastTurn = (await sessionRepo.get(session.id))?.turns.slice(-1)[0];
    // 非法声明未执行 → 不镜像 → 终态行无 plan
    expect(lastTurn?.plan).toBeUndefined();
  });
});
