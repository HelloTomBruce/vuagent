import { describe, expect, it } from "vitest";
import { MemoryStorageDriver } from "../src/storage/drivers/memory.driver.js";
import { WorkspaceRepository } from "../src/storage/repositories/workspace.repository.js";
import { SessionRepository } from "../src/storage/repositories/session.repository.js";
import { SettingsRepository } from "../src/storage/repositories/settings.repository.js";
import { ToolConfigRepository } from "../src/storage/repositories/tool-config.repository.js";
import { HarnessConfigRepository } from "../src/storage/repositories/harness-config.repository.js";
import { ConfigResolver } from "../src/core/config-resolver.js";
import { ToolRegistry } from "../src/core/tool-registry.js";
import { ActionHub } from "../src/core/action-hub.js";
import { AgentLoop } from "../src/core/agent-loop.js";
import { createContextStatusTool } from "../src/tools/system/context-tools.js";
import { resolveEffectiveBudgetRatio } from "../src/core/context-handle.js";
import { CONTEXT_PRESSURE_PREFIX } from "../src/core/history-builder.js";
import { MockDriver, type MockScript } from "./helpers/mock-driver.js";
import type { ModelDriverRequest } from "../src/adapters/model-driver.js";
import type { HarnessStreamEvent } from "../src/core/types.js";

/**
 * 模型自管上下文（TASK-104）端到端回归：
 * ① hybrid 默认口径——context_status 对模型可见 + 教学块同源注入 + handle 穿线后
 *    模型真实调用可拿到读数（观察通道全链路）；
 * ② harness 模式——工具经 hideTools 对模型隐藏 + 教学块不注入（声明与能力同源）；
 * ③ 压力警告——占用超 contextPressureWarnRatio 水位时注入 user 提示（每轮 ≤2 条）。
 */

class RecordingMockDriver extends MockDriver {
  requests: ModelDriverRequest[] = [];
  override async *generateStream(req: ModelDriverRequest) {
    this.requests.push(req);
    yield* super.generateStream(req);
  }
}

async function runContextTurn(opts: {
  executionPatch?: Record<string, unknown>;
  prompt?: string;
  profileContextWindow?: number;
  script?: MockScript;
}) {
  const driver = new MemoryStorageDriver();
  const workspaceRepo = new WorkspaceRepository(driver);
  const sessionRepo = new SessionRepository(driver);
  const settingsRepo = new SettingsRepository(driver);
  const harnessConfigRepo = new HarnessConfigRepository(driver);
  const configResolver = new ConfigResolver(harnessConfigRepo);
  const toolRegistry = new ToolRegistry();
  const actionHub = new ActionHub();
  const mockDriver = new RecordingMockDriver();

  toolRegistry.register(createContextStatusTool());

  const ws = await workspaceRepo.create({
    name: "Context Workspace",
    rootPath: "/tmp",
    permission: "read-write",
  });
  const session = await sessionRepo.create({ workspaceId: ws.id, title: "t" });
  await settingsRepo.createProfile({
    id: "test-model",
    name: "Test Model",
    provider: "openai",
    model: "test-mock-model",
    isDefault: true,
    ...(opts.profileContextWindow !== undefined ? { contextWindow: opts.profileContextWindow } : {}),
  });
  if (opts.executionPatch) {
    await harnessConfigRepo.patchNamespace("execution", opts.executionPatch);
  }

  mockDriver.setScript(
    opts.script ?? { steps: [[{ type: "text", text: "收到" }]] }
  );

  const loop = new AgentLoop({
    workspaceRepo,
    sessionRepo,
    settingsRepo,
    toolConfigRepo: new ToolConfigRepository(driver),
    configResolver,
    toolRegistry,
    actionHub,
    modelDriver: mockDriver,
  });

  const events: HarnessStreamEvent[] = [];
  for await (const evt of loop.runTurn({
    workspaceId: ws.id,
    sessionId: session.id,
    prompt: opts.prompt ?? "hi",
    permission: "auto",
  })) {
    events.push(evt);
  }

  const toolNames = (mockDriver.requests[0]?.tools ?? []).map(
    (t: { function: { name: string } }) => t.function.name
  );
  return { mockDriver, events, toolNames };
}

describe("模型自管上下文端到端（TASK-104）", () => {
  it("hybrid 默认：模型请求含 context_status，教学块同源注入；模型真实调用拿到读数", async () => {
    const { mockDriver, toolNames, events } = await runContextTurn({
      script: {
        steps: [
          [{ type: "tool_call", id: "call-1", name: "context_status", arguments: {} }],
          [{ type: "text", text: "占用已确认。" }],
        ],
      },
    });
    expect(toolNames).toContain("context_status");
    const systemContent = String(mockDriver.requests[0]?.messages?.[0]?.content ?? "");
    expect(systemContent).toContain("## 上下文自管");

    // 第二步请求回放工具结果：读数 JSON 进入 tool 消息（handle 穿线生效）
    const step2Messages = mockDriver.requests[1]?.messages ?? [];
    const toolResult = step2Messages.find(
      (m) => m.role === "tool" && String(m.content ?? "").includes("remainingTokens")
    );
    expect(toolResult).toBeDefined();
    // 无 error 事件（fail-closed 误伤会让工具执行报错并出现在事件流）
    expect(events.some((e) => e.type === "error")).toBe(false);
  });

  it("harness：context_status 经 hideTools 对模型隐藏，教学块不注入", async () => {
    const { mockDriver, toolNames } = await runContextTurn({
      executionPatch: { contextManagementMode: "harness" },
    });
    expect(toolNames).not.toContain("context_status");
    const systemContent = String(mockDriver.requests[0]?.messages?.[0]?.content ?? "");
    expect(systemContent).not.toContain("## 上下文自管");
  });

  it("压力警告：占用超水位注入 user 提示（带 marker，每轮 ≤2 条）", async () => {
    // 最小生效窗口 8000（clampWindow 下限）→ 警告水位 6000；超长 prompt 保证超水位
    const { mockDriver } = await runContextTurn({
      profileContextWindow: 8_000,
      prompt: "压力压力".repeat(4000),
    });
    const firstRequestMessages = mockDriver.requests[0]?.messages ?? [];
    const warnings = firstRequestMessages.filter((m) =>
      String(m.content ?? "").startsWith(CONTEXT_PRESSURE_PREFIX)
    );
    expect(warnings.length).toBeGreaterThanOrEqual(1);
    expect(warnings.length).toBeLessThanOrEqual(2);
    // 警告位于末尾（注入点在压缩投影前的活历史尾部，模型优先看到）
    expect(String(firstRequestMessages.at(-1)?.content ?? "").startsWith(CONTEXT_PRESSURE_PREFIX)).toBe(
      true
    );
  });

  it("未超水位（默认 128k 窗口）不注入压力警告", async () => {
    const { mockDriver } = await runContextTurn({ prompt: "hi" });
    const leaked = (mockDriver.requests[0]?.messages ?? []).some((m) =>
      String(m.content ?? "").startsWith(CONTEXT_PRESSURE_PREFIX)
    );
    expect(leaked).toBe(false);
  });
});

describe("上下文预算比例策略（评审 O-1 拍板）", () => {
  it("harness 用 0.85 水位；hybrid/model 用抬高的 0.95", () => {
    expect(
      resolveEffectiveBudgetRatio({ mode: "harness", contextBudgetRatio: 0.85, hybridCompactRatio: 0.95 })
    ).toBe(0.85);
    expect(
      resolveEffectiveBudgetRatio({ mode: "hybrid", contextBudgetRatio: 0.85, hybridCompactRatio: 0.95 })
    ).toBe(0.95);
    expect(
      resolveEffectiveBudgetRatio({ mode: "model", contextBudgetRatio: 0.85, hybridCompactRatio: 0.95 })
    ).toBe(0.95);
  });

  it("配置自定义值直通（harness 0.7 / hybrid 0.9）", () => {
    expect(
      resolveEffectiveBudgetRatio({ mode: "harness", contextBudgetRatio: 0.7, hybridCompactRatio: 0.9 })
    ).toBe(0.7);
    expect(
      resolveEffectiveBudgetRatio({ mode: "hybrid", contextBudgetRatio: 0.7, hybridCompactRatio: 0.9 })
    ).toBe(0.9);
  });
});
