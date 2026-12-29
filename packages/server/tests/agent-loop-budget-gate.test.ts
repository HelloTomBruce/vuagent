import { describe, it, expect, vi, afterEach } from "vitest";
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
import type { BudgetGate, BudgetGateDecision, BudgetUsageSnapshot, HarnessStreamEvent } from "../src/core/types.js";

/**
 * agent-loop budgetGate（envoy-budget-softlanding-design §4，TASK-169/173）：
 * - 步边界 80% 预警 → 挂起询问（spy 记账）；
 * - approve+budgetPatch 原地放宽上限续跑；deny 软着陆收尾；
 * - 不传 gate 的同脚本保持既有截断行为（零影响钉）。
 * 触发维度用 cost（costProvider 常量值即可确定性越线，无需真计价表）。
 */

describe("AgentLoop budgetGate（预算软着陆）", () => {
  async function setup() {
    const driver = new MemoryStorageDriver();
    const workspaceRepo = new WorkspaceRepository(driver);
    const sessionRepo = new SessionRepository(driver);
    const settingsRepo = new SettingsRepository(driver);
    const toolRegistry = new ToolRegistry();
    const actionHub = new ActionHub();
    const mockDriver = new MockDriver();

    const ws = await workspaceRepo.create({
      name: "Budget Gate Workspace",
      rootPath: "/tmp",
      permission: "read-write",
    });
    const session = await sessionRepo.create({
      workspaceId: ws.id,
      title: "Budget Gate Session",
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

    toolRegistry.register({
      name: "echo",
      description: "回声工具（推进步数用）",
      parameters: Type.Object({ x: Type.Optional(Type.String()) }),
      riskLevel: "low",
      requiresApproval: false,
      execute: async () => ({ echoed: true }),
    });

    return { ws, session, mockDriver, loop, sessionRepo };
  }

  const echoStep = (i: number) => [
    { type: "tool_call" as const, id: `call-${i}`, name: "echo", arguments: { x: String(i) } },
  ];
  const textStep = (text: string) => [{ type: "text" as const, text }];

  /** cost 维度确定性触发：costProvider 恒 0.9，限额 1 → 首个步边界即越 80% 预警线（并入各用例 gate） */
  const costNearLimit = { costUsd: 1, costProvider: async () => 0.9 };

  async function collectTurn(
    loop: AgentLoop,
    wsId: string,
    sessionId: string,
    req: Record<string, unknown>
  ): Promise<HarnessStreamEvent[]> {
    const events: HarnessStreamEvent[] = [];
    for await (const evt of loop.runTurn({
      workspaceId: wsId,
      sessionId,
      prompt: "预算软着陆测试",
      ...req,
    } as Parameters<AgentLoop["runTurn"]>[0])) {
      events.push(evt);
    }
    return events;
  }

  it("deny：80% 预警触发一次询问（每维度去重），软着陆后轮次正常完成", async () => {
    const { ws, session, mockDriver, loop, sessionRepo } = await setup();
    mockDriver.setScript({ steps: [echoStep(1), textStep("基于已有发现收尾")] });

    const gateCalls: BudgetUsageSnapshot[] = [];
    const gate: BudgetGate = {
      onRequestBudgetTopUp: async (usage) => {
        gateCalls.push(usage);
        return { decision: "deny" };
      },
    };

    await collectTurn(loop, ws.id, session.id, {
      maxSteps: 10,
      budgetGate: { ...gate, ...costNearLimit },
    });

    // 询问恰一次（cost 维度去重；deny 后软着陆不再询问）
    expect(gateCalls).toHaveLength(1);
    expect(gateCalls[0].costUsd).toEqual({ used: 0.9, limit: 1 });
    // 软着陆后模型按脚本自然收尾（未被截断）
    const lastTurn = (await sessionRepo.get(session.id))?.turns.slice(-1)[0];
    expect(lastTurn?.finishReason).toBe("natural");
    expect(lastTurn?.status).toBe("done");
  });

  it("approve+budgetPatch：原地放宽步数上限（3→8），轮次越过原上限继续执行", async () => {
    const { ws, session, mockDriver, loop, sessionRepo } = await setup();
    mockDriver.setScript({
      steps: [echoStep(1), echoStep(2), echoStep(3), echoStep(4), textStep("预算追加后完成")],
    });

    const gate: BudgetGate = {
      onRequestBudgetTopUp: async () => ({
        decision: "approve",
        budgetPatch: { maxSteps: 8 },
      }),
    };

    await collectTurn(loop, ws.id, session.id, {
      maxSteps: 3, // 原上限 3：无 patch 时 while 在 3 步后截断
      budgetGate: { ...gate, ...costNearLimit },
    });

    const lastTurn = (await sessionRepo.get(session.id))?.turns.slice(-1)[0];
    // patch 生效：跑满 5 步自然收尾，而非 3 步截断
    expect(lastTurn?.finishReason).toBe("natural");
    expect(lastTurn?.stepCount).toBe(5);
    expect(lastTurn?.status).toBe("done");
  });

  it("不传 budgetGate：同脚本在原上限处截断（既有行为零影响钉）", async () => {
    const { ws, session, mockDriver, loop, sessionRepo } = await setup();
    mockDriver.setScript({
      steps: [echoStep(1), echoStep(2), echoStep(3), echoStep(4), textStep("跑不到这里")],
    });

    await collectTurn(loop, ws.id, session.id, { maxSteps: 3 });

    const lastTurn = (await sessionRepo.get(session.id))?.turns.slice(-1)[0];
    expect(lastTurn?.finishReason).toBe("truncated");
    expect(lastTurn?.stepCount).toBe(3);
  });


  // ── watchdog 时序（design §11 承诺）：挂起暂停 / patch 全新窗口 / 负对照 ──
  // fake timers：挂起期间狂飙时钟，若暂停失效 watchdog 即开火（轮次 aborted）

  afterEach(() => {
    vi.useRealTimers();
  });

  it("watchdog 暂停：挂起等答复期间时钟狂飙不触发看门狗，恢复后按剩余顺延", async () => {
    vi.useFakeTimers();
    const { ws, session, mockDriver, loop, sessionRepo } = await setup();
    mockDriver.setScript({ steps: [echoStep(1), textStep("挂起后收尾")] });
    let resolveGate!: (d: BudgetGateDecision) => void;
    const gate: BudgetGate = {
      onRequestBudgetTopUp: () =>
        new Promise<BudgetGateDecision>((res) => {
          resolveGate = res;
        }),
    };

    const turnDone = (async () => {
      for await (const _ of loop.runTurn({
        workspaceId: ws.id,
        sessionId: session.id,
        prompt: "watchdog 暂停测试",
        maxSteps: 10,
        budgetGate: { ...gate, costUsd: 1, costProvider: async () => 0.9 },
      } as Parameters<AgentLoop["runTurn"]>[0])) {
        // drain
      }
    })();

    // 步边界触发挂起（flush 微任务直到 gate 被调）
    // gate 挂起点在步边界：flush 微任务直到 gate 被调（轮数留足，不依赖排空轮次；
    // CI 慢盘下步间真实 I/O（sqlite 落库）需要更多事件循环让位——500 轮在负载高时
    // 会在 gate 触发前耗尽（resolveGate 仍 undefined → TypeError），提到 5000）
    for (let i = 0; i < 5_000 && !resolveGate; i++) await vi.advanceTimersByTimeAsync(5);
    expect(resolveGate).toBeDefined();
    // 挂起期间狂飙 2 小时（远超默认 10min watchdog 窗口）——暂停失效则此处必
    // 开火中止、finishReason 断言失败：本用例兼作「advance 能力」的负对照
    await vi.advanceTimersByTimeAsync(2 * 60 * 60 * 1000);
    resolveGate({ decision: "deny" });
    await vi.advanceTimersByTimeAsync(1_000);
    await turnDone;

    const lastTurn = (await sessionRepo.get(session.id))?.turns.slice(-1)[0];
    expect(lastTurn?.finishReason).toBe("natural");
    expect(lastTurn?.status).toBe("done");
  });

  it("approve timeoutMs patch：恢复后按新上限开全新窗口（旧剩余清零）", async () => {
    vi.useFakeTimers();
    const { ws, session, mockDriver, loop, sessionRepo } = await setup();
    mockDriver.setScript({ steps: [echoStep(1), textStep("加时后收尾")] });
    let resolveGate!: (d: BudgetGateDecision) => void;
    const gate: BudgetGate = {
      onRequestBudgetTopUp: () =>
        new Promise<BudgetGateDecision>((res) => {
          resolveGate = res;
        }),
    };

    const turnDone = (async () => {
      for await (const _ of loop.runTurn({
        workspaceId: ws.id,
        sessionId: session.id,
        prompt: "watchdog 新窗口测试",
        maxSteps: 10,
        timeoutMs: 30_000, // 原窗口 30s
        budgetGate: { ...gate, costUsd: 1, costProvider: async () => 0.9 },
      } as Parameters<AgentLoop["runTurn"]>[0])) {
        // drain
      }
    })();

    // gate 挂起点在步边界：flush 微任务直到 gate 被调（轮数留足，不依赖排空轮次；
    // CI 慢盘下步间真实 I/O（sqlite 落库）需要更多事件循环让位——500 轮在负载高时
    // 会在 gate 触发前耗尽（resolveGate 仍 undefined → TypeError），提到 5000）
    for (let i = 0; i < 5_000 && !resolveGate; i++) await vi.advanceTimersByTimeAsync(5);
    resolveGate({ decision: "approve", budgetPatch: { timeoutMs: 3_600_000 } });
    // 恢复后狂飙 40 分钟：超出旧 30s 窗口、在新 1h 窗口内——新窗口语义生效则完成
    await vi.advanceTimersByTimeAsync(40 * 60 * 1000);
    await turnDone;

    const lastTurn = (await sessionRepo.get(session.id))?.turns.slice(-1)[0];
    expect(lastTurn?.finishReason).toBe("natural");
    expect(lastTurn?.status).toBe("done");
  });


  it("gate 抛异常：按 deny 软着陆兜底（fail 向优雅收尾），轮次不悬挂", async () => {
    const { ws, session, mockDriver, loop, sessionRepo } = await setup();
    mockDriver.setScript({ steps: [echoStep(1), textStep("异常兜底后收尾")] });

    const gate: BudgetGate = {
      onRequestBudgetTopUp: async () => {
        throw new Error("hub pipe broken");
      },
    };

    await collectTurn(loop, ws.id, session.id, {
      maxSteps: 10,
      budgetGate: { ...gate, ...costNearLimit },
    });

    const lastTurn = (await sessionRepo.get(session.id))?.turns.slice(-1)[0];
    expect(lastTurn?.finishReason).toBe("natural");
    expect(lastTurn?.status).toBe("done");
  });
});
