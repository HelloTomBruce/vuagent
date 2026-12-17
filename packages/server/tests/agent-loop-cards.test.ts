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
import type { HarnessStreamEvent, HarnessTool } from "../src/core/types.js";

/** find 结果断言收窄（未找到时直接失败） */
function must<T>(value: T | undefined | null): T {
  if (value === undefined || value === null) throw new Error("card not found");
  return value;
}

describe("AgentLoop 工具卡片持久化（TASK-006）", () => {
  async function setup() {
    const driver = new MemoryStorageDriver();
    const workspaceRepo = new WorkspaceRepository(driver);
    const sessionRepo = new SessionRepository(driver);
    const settingsRepo = new SettingsRepository(driver);
    const toolRegistry = new ToolRegistry();
    const actionHub = new ActionHub();
    const mockDriver = new MockDriver();

    const ws = await workspaceRepo.create({
      name: "Card WS",
      rootPath: "/tmp",
      permission: "read-write",
    });
    const session = await sessionRepo.create({
      workspaceId: ws.id,
      title: "Card Session",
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

    return { ws, session, toolRegistry, mockDriver, loop, sessionRepo, actionHub };
  }

  async function collect(
    loop: AgentLoop,
    req: { workspaceId: string; sessionId: string; prompt: string },
    onSuspended?: (actionId: string) => void
  ): Promise<HarnessStreamEvent[]> {
    const events: HarnessStreamEvent[] = [];
    for await (const evt of loop.runTurn(req)) {
      if (evt.type === "suspended") onSuspended?.(evt.actionId);
      events.push(evt);
    }
    return events;
  }

  it("ui_* 纯展示工具只持久化业务卡（双卡治理：调用链卡抑制）", async () => {
    const { ws, session, toolRegistry, mockDriver, loop, sessionRepo } =
      await setup();

    const chartTool: HarnessTool = {
      name: "ui_metric_chart",
      description: "展示统计趋势",
      parameters: { type: "object", properties: {} },
      riskLevel: "low",
      execute: async (ctx) => ({
        rendered: true,
        component: "ui_metric_chart",
        props: (ctx.args as Record<string, unknown>).props ?? { title: "QPS" },
      }),
    };
    toolRegistry.register(chartTool);

    mockDriver.setScript({
      steps: [
        [
          { type: "text", text: "好的，我来展示图表。" },
          {
            type: "tool_call",
            id: "call-chart-1",
            name: "ui_metric_chart",
            arguments: { title: "QPS" },
          },
        ],
        [{ type: "text", text: "图表已展示完毕。" }],
      ],
    });

    await collect(loop, {
      workspaceId: ws.id,
      sessionId: session.id,
      prompt: "展示图表",
    });

    const detail = await sessionRepo.get(session.id);
    const turn = detail!.turns[detail!.turns.length - 1];
    const cards = turn.cards ?? [];

    // 决策 A：纯展示 UI 工具成功出业务卡后，技术向调用链卡不再持久化
    expect(cards.some((c: any) => c.id === "call-call-chart-1")).toBe(false);

    const uiCard = must(cards.find((c: any) => c.id === "ui-call-chart-1"));
    expect(uiCard).toBeDefined();
    expect(uiCard.type).toBe("ui");
    expect(uiCard.data.component).toBe("ui_metric_chart");
    expect(uiCard.data.props).toEqual({ title: "QPS" });
    expect(typeof uiCard.data.contentOffset).toBe("number");
  });

  it("bash_run 结果经共享投影器持久化为 ui_terminal_log 卡（成功单卡治理）", async () => {    const { ws, session, toolRegistry, mockDriver, loop, sessionRepo } =
      await setup();

    const stubBash: HarnessTool = {
      name: "bash_run",
      description: "执行命令",
      parameters: { type: "object", properties: {} },
      riskLevel: "low",
      execute: async () => ({ stdout: "command output text", stderr: "", exitCode: 0 }),
    };
    toolRegistry.register(stubBash);

    mockDriver.setScript({
      steps: [
        [
          { type: "text", text: "执行命令。" },
          {
            type: "tool_call",
            id: "call-bash-9",
            name: "bash_run",
            arguments: { command: "echo hi" },
          },
        ],
        [{ type: "text", text: "完成。" }],
      ],
    });

    await collect(loop, {
      workspaceId: ws.id,
      sessionId: session.id,
      prompt: "执行",
    });

    const detail = await sessionRepo.get(session.id);
    const turn = detail!.turns[detail!.turns.length - 1];
    const cards = turn.cards ?? [];

    // 单卡治理：成功投影 ui_terminal_log 后不再保留伴生调用链卡
    expect(cards.find((c: any) => c.id === "call-call-bash-9")).toBeUndefined();
    const termCard = must(cards.find((c: any) => c.id === "ui-call-bash-9"));
    expect(termCard.type).toBe("ui");
    expect(termCard.data.component).toBe("ui_terminal_log");
    expect(termCard.data.props).toMatchObject({
      command: "echo hi",
      stdout: "command output text",
      status: "done",
      enforcement: "direct",
    });
    expect(typeof termCard.data.contentOffset).toBe("number");
  });

  it("bash_run 非零退出/失败时保留调用链卡供展开诊断", async () => {
    const { ws, session, toolRegistry, mockDriver, loop, sessionRepo } =
      await setup();

    toolRegistry.register({
      name: "bash_run",
      description: "执行命令",
      parameters: { type: "object", properties: {} },
      riskLevel: "low",
      execute: async () => ({ stdout: "", stderr: "exit 2", exitCode: 2 }),
    });
    mockDriver.setScript({
      steps: [
        [{ type: "tool_call", id: "call-bash-fail", name: "bash_run", arguments: { command: "false" } }],
        [{ type: "text", text: "失败。" }],
      ],
    });
    await collect(loop, { workspaceId: ws.id, sessionId: session.id, prompt: "跑" });

    const detail = await sessionRepo.get(session.id);
    const cards = detail!.turns.at(-1)!.cards ?? [];
    expect(cards.some((c: any) => c.id === "call-call-bash-fail")).toBe(true);
    const termCard = must(cards.find((c: any) => c.id === "ui-call-bash-fail"));
    expect(termCard.data.component).toBe("ui_terminal_log");
    expect(termCard.data.props.status).toBe("error");
  });

  it("review 驳回 bash_run：不产生 ui 终端卡（命令从未运行），调用链卡保留审批摘要", async () => {
    const { ws, session, toolRegistry, mockDriver, loop, sessionRepo, actionHub } = await setup();

    toolRegistry.register({
      name: "bash_run",
      description: "执行命令",
      parameters: { type: "object", properties: {} },
      riskLevel: "high",
      requiresApproval: true,
      execute: async () => ({ stdout: "never", stderr: "", exitCode: 0 }),
    });
    mockDriver.setScript({
      steps: [
        [{ type: "tool_call", id: "call-bash-deny", name: "bash_run", arguments: { command: "rm -rf build" } }],
        [{ type: "text", text: "好的，不执行。" }],
      ],
    });

    const events = await collect(
      loop,
      { workspaceId: ws.id, sessionId: session.id, prompt: "删掉 build" },
      (actionId) => {
        // 用户点击「驳回」
        actionHub.resolveAction(actionId, { approved: false, note: "不要删" });
      }
    );

    expect(events.some((e) => e.type === "suspended")).toBe(true);
    const detail = await sessionRepo.get(session.id);
    const cards = detail!.turns.at(-1)!.cards ?? [];
    // 命令从未执行：不能渲染成 exit 0 的「成功终端」卡
    expect(cards.some((c: any) => c.type === "ui" && c.data?.component === "ui_terminal_log")).toBe(false);
    // 调用链卡保留（审批摘要 + 入参可追溯）
    expect(cards.some((c: any) => c.id === "call-call-bash-deny")).toBe(true);
  });

  it("review 批准 bash_run：ui_terminal_log 卡持久化（实时与落库一致）", async () => {
    const { ws, session, toolRegistry, mockDriver, loop, sessionRepo, actionHub } = await setup();

    toolRegistry.register({
      name: "bash_run",
      description: "执行命令",
      parameters: { type: "object", properties: {} },
      riskLevel: "high",
      requiresApproval: true,
      execute: async () => ({ stdout: "approved output", stderr: "", exitCode: 0 }),
    });
    mockDriver.setScript({
      steps: [
        [{ type: "tool_call", id: "call-bash-ok", name: "bash_run", arguments: { command: "echo hi" } }],
        [{ type: "text", text: "执行完成。" }],
      ],
    });

    const events = await collect(
      loop,
      { workspaceId: ws.id, sessionId: session.id, prompt: "跑一下" },
      (actionId) => {
        actionHub.resolveAction(actionId, { approved: true, note: "批准" });
      }
    );

    expect(events.some((e) => e.type === "suspended")).toBe(true);
    const detail = await sessionRepo.get(session.id);
    const cards = detail!.turns.at(-1)!.cards ?? [];
    const termCard = must(cards.find((c: any) => c.id === "ui-call-bash-ok"));
    expect(termCard.type).toBe("ui");
    expect(termCard.data.component).toBe("ui_terminal_log");
    expect(termCard.data.props).toMatchObject({ stdout: "approved output", status: "done" });
  });

  it("非契约工具（返回非 rendered 对象）不产生 ui 卡", async () => {
    const { ws, session, toolRegistry, mockDriver, loop, sessionRepo } =
      await setup();

    const plainTool: HarnessTool = {
      name: "fs_read",
      description: "读文件",
      parameters: { type: "object", properties: {} },
      riskLevel: "low",
      execute: async () => "plain file content",
    };
    toolRegistry.register(plainTool);

    mockDriver.setScript({
      steps: [
        [
          { type: "text", text: "读取文件。" },
          {
            type: "tool_call",
            id: "call-read-1",
            name: "fs_read",
            arguments: { filePath: "a.txt" },
          },
        ],
        [{ type: "text", text: "读完。" }],
      ],
    });

    await collect(loop, {
      workspaceId: ws.id,
      sessionId: session.id,
      prompt: "读",
    });

    const detail = await sessionRepo.get(session.id);
    const turn = detail!.turns[detail!.turns.length - 1];

    expect((turn.cards ?? []).some((c: any) => c.id === "ui-call-read-1")).toBe(false);
    expect((turn.cards ?? []).some((c: any) => c.id === "call-call-read-1")).toBe(true);
    expect((turn.cards ?? []).some((c: any) => c.id.startsWith("term-"))).toBe(false);
  });

  it("fs_edit 成功时自然投影 diff 卡片，无需模型调用 ui_code_diff", async () => {
    const { ws, session, toolRegistry, mockDriver, loop, sessionRepo } =
      await setup();

    const stubEdit: HarnessTool = {
      name: "fs_edit",
      description: "修改文件",
      parameters: { type: "object", properties: {} },
      riskLevel: "low",
      execute: async () => ({ success: true, replaced: 1 }),
    };
    toolRegistry.register(stubEdit);

    mockDriver.setScript({
      steps: [
        [
          { type: "text", text: "修改代码。" },
          {
            type: "tool_call",
            id: "call-edit-1",
            name: "fs_edit",
            arguments: {
              filePath: "src/main.ts",
              oldString: "const a = 1;",
              newString: "const a = 2;",
            },
          },
        ],
        [{ type: "text", text: "修改完毕。" }],
      ],
    });

    await collect(loop, {
      workspaceId: ws.id,
      sessionId: session.id,
      prompt: "修改",
    });

    const detail = await sessionRepo.get(session.id);
    const turn = detail!.turns[detail!.turns.length - 1];
    const cards = turn.cards ?? [];

    expect(cards.find((c: any) => c.id === "call-call-edit-1")).toBeUndefined();
    const diffCard = must(cards.find((c: any) => c.id === "ui-call-edit-1"));
    expect(diffCard).toBeDefined();
    expect(diffCard.type).toBe("ui");
    expect(diffCard.data.component).toBe("ui_code_diff");
    expect(diffCard.data.props).toMatchObject({
      fileName: "src/main.ts",
      oldText: "const a = 1;",
      newText: "const a = 2;",
      layout: "unified",
    });
    expect(typeof diffCard.data.contentOffset).toBe("number");
  });
});
