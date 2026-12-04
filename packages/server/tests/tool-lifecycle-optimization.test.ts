/**
 * 工具注入与上下文预算优化（WP1–WP4）端到端测试：
 * - WP2：estimateToolDefinitionsTokens、LiveContextHandle 扣除 toolDefinitionsTokens、
 *        estimateParts 合并计入 kind="system"、AgentLoop 压力预警与 usage.parts 口径对齐
 * - WP3：deferredLoadingMode（默认 off / auto / always）、tool_search 多步激活与前缀稳定、
 *        allowedTools/disabledTools、read-only 隐藏写工具、
 *        轮中禁用保缓存（执行拦截 + 下一轮移除）
 * - WP4：mcpReadyWaiter 开轮前有界等待使首轮可见 MCP 工具
 */
import { describe, it, expect } from "vitest";
import { Type } from "@sinclair/typebox";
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
import {
  ContextCompactor,
  TOOL_DEFINITION_WRAPPER_TOKENS,
  TOOL_DEFINITIONS_LIST_OVERHEAD_TOKENS,
} from "../src/core/context-compactor.js";
import { LiveContextHandle } from "../src/core/context-handle.js";
import { FsReadTool, FsWriteTool } from "../src/tools/system/fs-tools.js";
import { BashRunTool } from "../src/tools/system/bash-tool.js";
import { UIFormTool, UIMetricChartTool } from "../src/tools/ui/protocol-tools.js";
import { createToolSearchTool, TOOL_SEARCH_TOOL_NAME } from "../src/tools/system/tool-search-tool.js";
import { CONTEXT_PRESSURE_PREFIX } from "../src/core/history-builder.js";
import { MockDriver } from "./helpers/mock-driver.js";
import type { ModelDriverRequest, ModelStreamChunk } from "../src/adapters/model-driver.js";
import type { HarnessStreamEvent, HarnessTool } from "../src/core/types.js";

class RecordingMockDriver extends MockDriver {
  requests: ModelDriverRequest[] = [];
  override async *generateStream(req: ModelDriverRequest): AsyncIterable<ModelStreamChunk> {
    this.requests.push(req);
    yield* super.generateStream(req);
  }
}

async function createTestHarness(opts?: {
  workspacePermission?: "read-only" | "read-write" | "danger";
  toolsPatch?: Record<string, unknown>;
  executionPatch?: Record<string, unknown>;
  profileContextWindow?: number;
  extraTools?: HarnessTool[];
  mcpReadyWaiter?: (ms: number) => Promise<void>;
}) {
  const driver = new MemoryStorageDriver();
  const workspaceRepo = new WorkspaceRepository(driver);
  const sessionRepo = new SessionRepository(driver);
  const settingsRepo = new SettingsRepository(driver);
  const toolConfigRepo = new ToolConfigRepository(driver);
  const harnessConfigRepo = new HarnessConfigRepository(driver);
  const configResolver = new ConfigResolver(harnessConfigRepo);
  const toolRegistry = new ToolRegistry();
  const actionHub = new ActionHub();
  const mockDriver = new RecordingMockDriver();

  toolRegistry
    .register(FsReadTool)
    .register(FsWriteTool)
    .register(BashRunTool)
    .register(UIFormTool)
    .register(UIMetricChartTool)
    .register(createToolSearchTool());

  for (const extra of opts?.extraTools ?? []) {
    toolRegistry.register(extra);
  }

  const ws = await workspaceRepo.create({
    name: "Opt WS",
    rootPath: "/tmp/vuagent-opt-test",
    permission: opts?.workspacePermission ?? "read-write",
  });
  const session = await sessionRepo.create({ workspaceId: ws.id, title: "opt" });
  await settingsRepo.createProfile({
    id: "m1",
    name: "M1",
    provider: "openai",
    model: "mock-model",
    isDefault: true,
    ...(opts?.profileContextWindow !== undefined
      ? { contextWindow: opts.profileContextWindow }
      : {}),
  });

  if (opts?.toolsPatch) {
    await harnessConfigRepo.patchNamespace("tools", opts.toolsPatch);
  }
  if (opts?.executionPatch) {
    await harnessConfigRepo.patchNamespace("execution", opts.executionPatch);
  }

  const loop = new AgentLoop({
    workspaceRepo,
    sessionRepo,
    settingsRepo,
    toolConfigRepo,
    configResolver,
    toolRegistry,
    actionHub,
    modelDriver: mockDriver,
    mcpReadyWaiter: opts?.mcpReadyWaiter,
  });

  return {
    ws,
    session,
    toolConfigRepo,
    harnessConfigRepo,
    toolRegistry,
    mockDriver,
    loop,
  };
}

describe("WP2：toolsDefinition Token 估算与预算对齐", () => {
  it("estimateToolDefinitionsTokens 精确估算并按数组引用缓存，estimateParts 计入 kind=system", () => {
    const compactor = new ContextCompactor();
    const tools = [
      {
        type: "function" as const,
        function: {
          name: "big_tool",
          description: "描述 ".repeat(100),
          parameters: {
            type: "object",
            properties: { payload: { type: "string", description: "字段说明 ".repeat(50) } },
          },
        },
      },
    ];
    const t1 = compactor.estimateToolDefinitionsTokens(tools);
    const t2 = compactor.estimateToolDefinitionsTokens(tools);
    expect(t1).toBeGreaterThan(200);
    expect(t2).toBe(t1);

    // 口径自洽：总量 = 列表开销 + Σ 单工具边际成本（界面逐项合计据此对账，
    // 不再靠「总量 - 8」反推；两个方法由同一份实现保证不漂移）
    expect(
      compactor.estimateToolDefinitionsTokens(tools)
    ).toBe(TOOL_DEFINITIONS_LIST_OVERHEAD_TOKENS + compactor.estimateToolDefinitionTokens(tools[0]));
    expect(compactor.estimateToolDefinitionsTokens([])).toBe(0);
    expect(compactor.estimateToolDefinitionTokens(tools[0])).toBeGreaterThan(
      TOOL_DEFINITION_WRAPPER_TOKENS
    );

    // 多工具：列表开销只算一次，且不被摊进任何一条明细
    const two = [tools[0], { ...tools[0], function: { ...tools[0].function, name: "second_tool" } }];
    expect(compactor.estimateToolDefinitionsTokens(two)).toBe(
      TOOL_DEFINITIONS_LIST_OVERHEAD_TOKENS +
        compactor.estimateToolDefinitionTokens(two[0]) +
        compactor.estimateToolDefinitionTokens(two[1])
    );

    const parts = compactor.estimateParts(
      [
        { role: "system", content: "sys" },
        { role: "user", content: "hi" },
      ],
      { toolDefinitionTokens: t1 }
    );
    const sysPart = parts.find((p) => p.kind === "system");
    expect(sysPart).toBeDefined();
    expect(sysPart!.label).toContain(`含工具定义 ${t1} tokens`);
    expect(sysPart!.tokens).toBeGreaterThan(t1);
  });

  it("LiveContextHandle.estimate() 扣除 toolDefinitionsTokens 并同步更新 remainingTokens", () => {
    const compactor = new ContextCompactor();
    const messages = [
      { role: "system" as const, content: "system" },
      { role: "user" as const, content: "hello" },
    ];
    const msgTokens = compactor.estimateTokens(messages);
    const handle = new LiveContextHandle({
      messages,
      compactor,
      effectiveWindowTokens: 10_000,
      budgetRatio: 0.85,
      getToolDefinitionsTokens: () => 2_000,
    });
    const est = handle.estimate();
    expect(est.toolDefinitionsTokens).toBe(2_000);
    expect(est.totalTokens).toBe(msgTokens + 2_000);
    expect(est.requestTokens).toBe(msgTokens + 2_000);
    expect(est.remainingTokens).toBe(8_500 - (msgTokens + 2_000));
    expect(est.parts.find((p) => p.kind === "system")?.label).toContain("含工具定义 2000 tokens");
  });

  it("AgentLoop：大体积 toolsDefinition 计入压力预警与 usage.parts[system]", async () => {
    const hugeTool: HarnessTool = {
      name: "huge_schema_tool",
      description: "超大工具描述 ".repeat(1200),
      parameters: Type.Object({
        fieldA: Type.String({ description: "参数说明 ".repeat(800) }),
      }),
      execute: async () => ({ ok: true }),
    };
    const { ws, session, mockDriver, loop } = await createTestHarness({
      profileContextWindow: 8_000, // 警告水位 = 6000
      extraTools: [hugeTool],
    });
    mockDriver.setScript({ steps: [[{ type: "text", text: "ok" }]] });

    const events: HarnessStreamEvent[] = [];
    for await (const evt of loop.runTurn({
      workspaceId: ws.id,
      sessionId: session.id,
      prompt: "hi",
      permission: "auto",
    })) {
      events.push(evt);
    }

    // 工具本身已经超过 6000 tokens 警告水位，应立即触发压力提醒
    const msgs = mockDriver.requests[0]?.messages ?? [];
    expect(
      msgs.some((m) => String(m.content ?? "").startsWith(CONTEXT_PRESSURE_PREFIX))
    ).toBe(true);

    const usageEvt = events.find((e) => e.type === "usage") as
      | Extract<HarnessStreamEvent, { type: "usage" }>
      | undefined;
    const sysPart = usageEvt?.parts?.find((p) => p.kind === "system");
    expect(sysPart?.label).toContain("含工具定义");
  });
});

describe("WP3 & 决策项：延迟加载、场景 Profile、只读隐藏与轮中保缓存", () => {
  it("决策 #1：deferredLoadingMode 默认 off（全量发送且隐藏 tool_search）", async () => {
    const { ws, session, mockDriver, loop } = await createTestHarness();
    mockDriver.setScript({ steps: [[{ type: "text", text: "ok" }]] });

    for await (const _ of loop.runTurn({
      workspaceId: ws.id,
      sessionId: session.id,
      prompt: "hi",
      permission: "auto",
    })) {
      // consume
    }

    const toolNames = (mockDriver.requests[0]?.tools ?? []).map((t) => t.function.name);
    expect(toolNames).toContain("ui_metric_chart");
    expect(toolNames).not.toContain(TOOL_SEARCH_TOOL_NAME);
  });

  it("deferredLoadingMode=always：隐藏 deferrable 工具并注入目录，tool_search 激活后下一步追加到末尾", async () => {
    const mcpAlpha: HarnessTool = {
      name: "mcp__srv__alpha",
      description: "[MCP:srv] 查询工单状态",
      parameters: Type.Object({ id: Type.String() }),
      category: "mcp",
      deferrable: true,
      execute: async (ctx) => ({ id: ctx.args.id }),
    };
    const { ws, session, mockDriver, loop } = await createTestHarness({
      toolsPatch: { deferredLoadingMode: "always" },
      extraTools: [mcpAlpha],
    });

    mockDriver.setScript({
      steps: [
        [
          {
            type: "tool_call",
            id: "c1",
            name: TOOL_SEARCH_TOOL_NAME,
            arguments: { query: "工单" },
          },
        ],
        [
          {
            type: "tool_call",
            id: "c2",
            name: "mcp__srv__alpha",
            arguments: { id: "T-1" },
          },
        ],
        [{ type: "text", text: "done" }],
      ],
    });

    const events: HarnessStreamEvent[] = [];
    for await (const evt of loop.runTurn({
      workspaceId: ws.id,
      sessionId: session.id,
      prompt: "查工单",
      permission: "auto",
    })) {
      events.push(evt);
    }

    const step1Names = (mockDriver.requests[0]?.tools ?? []).map((t) => t.function.name);
    expect(step1Names).toContain(TOOL_SEARCH_TOOL_NAME);
    expect(step1Names).toContain("fs_read");
    expect(step1Names).not.toContain("ui_metric_chart");
    expect(step1Names).not.toContain("mcp__srv__alpha");

    const sysPrompt = String(mockDriver.requests[0]?.messages?.[0]?.content ?? "");
    expect(sysPrompt).toContain("## 可按需加载工具");
    expect(sysPrompt).toContain("mcp__srv__alpha");

    const step2Names = (mockDriver.requests[1]?.tools ?? []).map((t) => t.function.name);
    // 前缀保持不变，新激活的 mcp__srv__alpha 追加到末尾
    expect(step2Names.slice(0, step1Names.length)).toEqual(step1Names);
    expect(step2Names[step2Names.length - 1]).toBe("mcp__srv__alpha");

    const mcpRes = events.find(
      (e) => e.type === "tool_call_result" && e.toolName === "mcp__srv__alpha"
    ) as Extract<HarnessStreamEvent, { type: "tool_call_result" }> | undefined;
    expect(mcpRes?.status).toBe("done");
  });

  it("决策 #2：轮中禁用工具保缓存（本轮 toolsDefinition 不变但 disabledGuard 拦截，下一轮才移除）", async () => {
    const { ws, session, toolConfigRepo, mockDriver, loop } = await createTestHarness();

    let step = 0;
    mockDriver.setScript({
      steps: [
        [{ type: "tool_call", id: "c1", name: "fs_read", arguments: { filePath: "missing.txt" } }],
        [{ type: "tool_call", id: "c2", name: "fs_read", arguments: { filePath: "missing.txt" } }],
        [{ type: "text", text: "ok" }],
      ],
    });

    const events: HarnessStreamEvent[] = [];
    for await (const evt of loop.runTurn({
      workspaceId: ws.id,
      sessionId: session.id,
      prompt: "test",
      permission: "auto",
    })) {
      events.push(evt);
      if (evt.type === "tool_call_result" && evt.toolCallId === "c1" && step === 0) {
        step++;
        // 在 Step 1 执行完、Step 2 请求前模拟管理员中途禁用 fs_read
        await toolConfigRepo.setEnabled("fs_read", false);
      }
    }

    // Step 1 与 Step 2 的 tools 列表完全一致（保前缀缓存）
    expect(mockDriver.requests[1]?.tools).toEqual(mockDriver.requests[0]?.tools);

    // 但 Step 2 实际调用 fs_read 被 disabledGuard 拦截报错
    const c2Result = events.find(
      (e) => e.type === "tool_call_result" && e.toolCallId === "c2"
    ) as Extract<HarnessStreamEvent, { type: "tool_call_result" }> | undefined;
    expect(c2Result?.status).toBe("error");
    expect(c2Result?.error).toContain("已被禁用");

    // 下一轮（新 Turn）开始，fs_read 从 toolsDefinition 中移除
    mockDriver.requests = [];
    mockDriver.setScript({ steps: [[{ type: "text", text: "next" }]] });
    for await (const _ of loop.runTurn({
      workspaceId: ws.id,
      sessionId: session.id,
      prompt: "next turn",
      permission: "auto",
    })) {
      // consume
    }
    const nextTurnNames = (mockDriver.requests[0]?.tools ?? []).map((t) => t.function.name);
    expect(nextTurnNames).not.toContain("fs_read");
  });

  it("决策 #3：read-only 权限或只读工作区下对模型隐藏写工具（writesWorkspace=true）", async () => {
    const { ws, session, mockDriver, loop } = await createTestHarness({
      workspacePermission: "read-write",
    });
    mockDriver.setScript({ steps: [[{ type: "text", text: "readonly" }]] });

    for await (const _ of loop.runTurn({
      workspaceId: ws.id,
      sessionId: session.id,
      prompt: "查看代码",
      permission: "read-only",
    })) {
      // consume
    }

    const toolNames = (mockDriver.requests[0]?.tools ?? []).map((t) => t.function.name);
    expect(toolNames).toContain("fs_read");
    expect(toolNames).not.toContain("fs_write");
    expect(toolNames).not.toContain("bash_run");
  });

  it("disabledTools 屏蔽全部 ui_* 工具：块按 hasL1 裁剪（bash 审批可见仅保留基础两行），强行调用触发策略禁用报错", async () => {
    const { ws, session, mockDriver, loop } = await createTestHarness();
    mockDriver.setScript({
      steps: [
        [
          {
            type: "tool_call",
            id: "c1",
            name: "ui_form",
            arguments: { title: "t", fields: [{ name: "x", label: "x", type: "text" }] },
          },
        ],
        [{ type: "text", text: "done" }],
      ],
    });

    const events: HarnessStreamEvent[] = [];
    for await (const evt of loop.runTurn({
      workspaceId: ws.id,
      sessionId: session.id,
      prompt: "run without ui",
      permission: "auto",
      disabledTools: ["ui_form", "ui_metric_chart"],
    })) {
      events.push(evt);
    }

    const toolNames = (mockDriver.requests[0]?.tools ?? []).map((t) => t.function.name);
    expect(toolNames).toContain("fs_read");
    expect(toolNames).not.toContain("ui_form");
    expect(toolNames).not.toContain("ui_metric_chart");

    // Phase 3.3 hasL1 口径：bash_run（requiresApproval）可见 → 保留基础两行
    // （数据非指令 + cancel 合法性），L2 secret 句与 L3 协作句按级别裁掉。
    // 旧断言「整块省略」基于块=UI 工具专属说明的旧设计，已被 §3.3 取代。
    const sysPrompt = String(mockDriver.requests[0]?.messages?.[0]?.content ?? "");
    expect(sysPrompt).toContain("## UI 交互结果说明");
    expect(sysPrompt).toContain("合法的用户意图");
    expect(sysPrompt).not.toContain("敏感值");
    expect(sysPrompt).not.toContain("增量编辑不会唤醒你");

    const res = events.find((e) => e.type === "tool_call_result") as
      | Extract<HarnessStreamEvent, { type: "tool_call_result" }>
      | undefined;
    expect(res?.status).toBe("error");
    expect(res?.error).toContain("已被禁用");
  });

  it("allowedTools & disabledTools：请求级单调收紧可见工具集合", async () => {
    const { ws, session, mockDriver, loop } = await createTestHarness();
    mockDriver.setScript({ steps: [[{ type: "text", text: "ok" }]] });

    for await (const _ of loop.runTurn({
      workspaceId: ws.id,
      sessionId: session.id,
      prompt: "narrow",
      permission: "auto",
      allowedTools: ["fs_read", "fs_write"],
      disabledTools: ["fs_write"],
    })) {
      // consume
    }

    const toolNames = (mockDriver.requests[0]?.tools ?? []).map((t) => t.function.name);
    expect(toolNames).toEqual(["fs_read"]);
  });

  it("WP4：mcpReadyWaiter 开轮前等待 MCP 异步注册完成，首轮即可见 MCP 工具", async () => {
    let waiterCalled = false;
    const lateMcpTool: HarnessTool = {
      name: "mcp__late__lookup",
      description: "[MCP:late] 延迟连上的工具",
      parameters: Type.Object({}),
      category: "mcp",
      deferrable: true,
      execute: async () => ({ ok: true }),
    };
    const { ws, session, toolRegistry, mockDriver, loop } = await createTestHarness({
      mcpReadyWaiter: async () => {
        waiterCalled = true;
        await new Promise((r) => setTimeout(r, 20));
        toolRegistry.register(lateMcpTool);
      },
    });
    mockDriver.setScript({ steps: [[{ type: "text", text: "ok" }]] });

    for await (const _ of loop.runTurn({
      workspaceId: ws.id,
      sessionId: session.id,
      prompt: "check mcp",
      permission: "auto",
    })) {
      // consume
    }

    expect(waiterCalled).toBe(true);
    const toolNames = (mockDriver.requests[0]?.tools ?? []).map((t) => t.function.name);
    expect(toolNames).toContain("mcp__late__lookup");
  });

  it("liveToolResultMaxChars 独立配置：默认 30000 不截断常规 MCP 大列表，且支持放宽至 100000", async () => {
    const bigPayload = JSON.stringify({
      documents: Array.from({ length: 80 }, (_, i) => ({
        id: `doc-${i}`,
        title: `文档标题 ${i} `.repeat(3),
      })),
    }); // ~8000+ 字符，远超历史压缩 2000，但低于默认 liveToolResultMaxChars=30000
    const bigMcpTool: HarnessTool = {
      name: "mcp__kb__kb_list",
      description: "[MCP:kb] list docs",
      parameters: Type.Object({}),
      category: "mcp",
      execute: async () => bigPayload,
    };
    const { ws, session, mockDriver, loop } = await createTestHarness({
      extraTools: [bigMcpTool],
    });
    mockDriver.setScript({
      steps: [
        [{ type: "tool_call", id: "c1", name: "mcp__kb__kb_list", arguments: {} }],
        [{ type: "text", text: "done" }],
      ],
    });

    for await (const _ of loop.runTurn({
      workspaceId: ws.id,
      sessionId: session.id,
      prompt: "list kb",
      permission: "auto",
    })) {
      // consume
    }

    const step2Msgs = mockDriver.requests[1]?.messages ?? [];
    const toolMsg = step2Msgs.find((m) => m.role === "tool" && m.name === "mcp__kb__kb_list");
    expect(toolMsg).toBeDefined();
    expect(toolMsg!.content).toBe(bigPayload);

    // 验证配置上限可放宽至 100000
    const veryLong = "X".repeat(80_000);
    const hugeMcpTool: HarnessTool = {
      name: "mcp__kb__kb_dump",
      description: "dump",
      parameters: Type.Object({}),
      category: "mcp",
      execute: async () => veryLong,
    };
    const h2 = await createTestHarness({
      toolsPatch: undefined,
      executionPatch: { liveToolResultMaxChars: 100_000 },
      extraTools: [hugeMcpTool],
    });
    h2.mockDriver.setScript({
      steps: [
        [{ type: "tool_call", id: "c1", name: "mcp__kb__kb_dump", arguments: {} }],
        [{ type: "text", text: "ok" }],
      ],
    });
    for await (const _ of h2.loop.runTurn({
      workspaceId: h2.ws.id,
      sessionId: h2.session.id,
      prompt: "dump",
      permission: "auto",
    })) {
      // consume
    }
    const msg2 = h2.mockDriver.requests[1]?.messages?.find(
      (m) => m.role === "tool" && m.name === "mcp__kb__kb_dump"
    );
    expect(msg2?.content).toBe(veryLong);
  });
});


describe("Phase 3.3：UI 交互说明块按可见级别裁剪（agent-loop 端到端）", () => {
  it("默认可见集（ui_form=L2）：含 secret 句、无协作句（无 L3 工具）", async () => {
    const { ws, session, mockDriver, loop } = await createTestHarness();
    mockDriver.setScript({ steps: [[{ type: "text", text: "ok" }]] });
    for await (const _ of loop.runTurn({
      workspaceId: ws.id, sessionId: session.id, prompt: "hi", permission: "auto",
    })) { /* consume */ }
    const sysPrompt = String(mockDriver.requests[0]?.messages?.[0]?.content ?? "");
    expect(sysPrompt).toContain("## UI 交互结果说明");
    expect(sysPrompt).toContain("敏感值");
    expect(sysPrompt).toContain("合法的用户意图");
    expect(sysPrompt).not.toContain("增量编辑不会唤醒你");
  });

  it("禁用全部交互工具（L0-only）：整块不注入", async () => {
    const { ws, session, mockDriver, loop } = await createTestHarness();
    mockDriver.setScript({ steps: [[{ type: "text", text: "ok" }]] });
    for await (const _ of loop.runTurn({
      workspaceId: ws.id, sessionId: session.id, prompt: "hi", permission: "auto",
      disabledTools: ["ui_form", "bash_run"],
    })) { /* consume */ }
    const sysPrompt = String(mockDriver.requests[0]?.messages?.[0]?.content ?? "");
    expect(sysPrompt).not.toContain("## UI 交互结果说明");
  });

  it("仅 L1 审批工具可见（bash_run）：保留 cancel 合法性、无 secret 与协作句", async () => {
    const { ws, session, mockDriver, loop } = await createTestHarness();
    mockDriver.setScript({ steps: [[{ type: "text", text: "ok" }]] });
    for await (const _ of loop.runTurn({
      workspaceId: ws.id, sessionId: session.id, prompt: "hi", permission: "auto",
      disabledTools: ["ui_form"],
    })) { /* consume */ }
    const sysPrompt = String(mockDriver.requests[0]?.messages?.[0]?.content ?? "");
    expect(sysPrompt).toContain("## UI 交互结果说明");
    expect(sysPrompt).toContain("合法的用户意图");
    expect(sysPrompt).not.toContain("敏感值");
    expect(sysPrompt).not.toContain("增量编辑不会唤醒你");
  });

  it("可见 L3 协作工具：追加协作句（无 L2 时无 secret 句）", async () => {
    const l3Tool: HarnessTool = {
      name: "ui_custom_collab",
      description: "协作工具",
      parameters: { type: "object", properties: {} },
      category: "ui",
      interaction: {
        level: "L3",
        timeoutMeaning: "cancel",
        resultSchema: Type.Object({}),
      },
      execute: async () => ({ rendered: true, component: "ui_custom_collab", props: {} }),
    };
    const { ws, session, mockDriver, loop } = await createTestHarness({ extraTools: [l3Tool] });
    mockDriver.setScript({ steps: [[{ type: "text", text: "ok" }]] });
    for await (const _ of loop.runTurn({
      workspaceId: ws.id, sessionId: session.id, prompt: "hi", permission: "auto",
      disabledTools: ["ui_form"],
    })) { /* consume */ }
    const sysPrompt = String(mockDriver.requests[0]?.messages?.[0]?.content ?? "");
    expect(sysPrompt).toContain("增量编辑不会唤醒你");
    expect(sysPrompt).not.toContain("敏感值");
  });
});
