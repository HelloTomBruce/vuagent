/**
 * 双卡治理（已拍板决策 A）：纯展示 UI 工具成功产出业务卡后，伴生的技术向
 * 调用链卡（`{component, rendered, props}` 回执）不再持久化——前端 reducer
 * 同口径移除，两端一致（刷新后历史不会「复活」第二张卡）。
 *
 * 保留 call 卡的场景：L1/L2/L3 交互工具（审计轨迹）、执行失败（报错详情）。
 */
import { describe, expect, it } from "vitest";
import { executeToolCallStep } from "../src/core/tool-step-executor.js";
import { MemoryStorageDriver } from "../src/storage/drivers/memory.driver.js";
import { WorkspaceRepository } from "../src/storage/repositories/workspace.repository.js";
import { SessionRepository } from "../src/storage/repositories/session.repository.js";
import { ToolConfigRepository } from "../src/storage/repositories/tool-config.repository.js";
import { ToolRegistry } from "../src/core/tool-registry.js";
import { ActionHub, type ActionResponse } from "../src/core/action-hub.js";
import { TelemetryLedger } from "../src/core/telemetry.js";
import { OpsReporter } from "../src/core/ops-reporter.js";
import { createNoopSink } from "../src/core/event-sink.js";
import { UIMetricChartTool, UIFormTool } from "../src/tools/ui/protocol-tools.js";
import type { HarnessTool } from "../src/core/types.js";

interface StepResult {
  cards: Array<{ id: string; type: string; data: any }>;
}

async function runStep(
  tool: HarnessTool,
  callName: string,
  args: Record<string, unknown>,
  respond?: (resolve: (r: ActionResponse) => void) => void,
): Promise<StepResult> {
  const driver = new MemoryStorageDriver();
  const workspaceRepo = new WorkspaceRepository(driver);
  const sessionRepo = new SessionRepository(driver);
  const ws = await workspaceRepo.create({ name: "w", rootPath: process.cwd(), permission: "read-write" });
  const session = await sessionRepo.create({ workspaceId: ws.id, permission: "auto" });
  const toolConfigRepo = new ToolConfigRepository(driver);
  const registry = new ToolRegistry();
  registry.register(tool);
  const actionHub = new ActionHub();
  const ops = new OpsReporter(createNoopSink(), { sessionId: session.id, turnId: "t1" });
  const cards: StepResult["cards"] = [];

  const run = (async () => {
    for await (const _evt of executeToolCallStep(
      { toolConfigRepo, sessionRepo, toolRegistry: registry, actionHub, ops },
      {
        calls: [{ id: "call-dual-1", name: callName, argumentsStr: JSON.stringify(args) }],
        runSignal: new AbortController().signal,
        workspace: ws,
        sessionId: session.id,
        effectiveMode: "auto",
        sessionPermissionAtStart: session.permission,
        approvalTimeoutMs: 5_000,
        bashTimeoutCeilingMs: 10_000,
        getContentLength: () => 0,
        accumulatedCards: cards,
        messages: [],
        telemetry: new TelemetryLedger("t1"),
      },
    )) {
      /* 事件本身不在本用例断言范围 */
    }
  })();

  if (respond) {
    for (let i = 0; i < 200 && !actionHub.getSuspended("call-dual-1"); i++) {
      await new Promise((r) => setTimeout(r, 5));
    }
    expect(actionHub.getSuspended("call-dual-1")).toBeDefined();
    respond((r) => actionHub.resolveAction("call-dual-1", r));
  }
  await run;
  return { cards };
}

describe("双卡治理：纯展示 UI 工具不持久化调用链卡", () => {
  it("ui_metric_chart（无 interaction）：只留业务卡", async () => {
    const { cards } = await runStep(UIMetricChartTool, "ui_metric_chart", {
      title: "QPS",
      chartType: "line",
      series: [{ label: "10:00", value: 3 }],
    });
    expect(cards.map((c) => c.id)).toEqual(["ui-call-dual-1"]);
    expect(cards[0].type).toBe("ui");
    expect(cards[0].data.component).toBe("ui_metric_chart");
    // 技术向回执卡（{component, rendered, props}）已移除
    expect(cards.some((c) => c.id === "call-call-dual-1")).toBe(false);
  });

  it("L2 交互工具（ui_form）：调用链卡保留作审计轨迹", async () => {
    const { cards } = await runStep(
      UIFormTool,
      "ui_form",
      { title: "配置", fields: [{ key: "env", label: "环境", type: "text" }] },
      (resolve) => resolve({ approved: true, envelope: { kind: "submit", values: { env: "prod" } } } as never),
    );
    expect(cards.some((c) => c.id === "call-call-dual-1")).toBe(true);
    expect(cards.find((c) => c.id === "call-call-dual-1")!.data.status).toBe("done");
    // 交互卡仍在（原位收敛）
    const uiCard = cards.find((c) => c.type === "ui" && c.data?.component === "ui_form");
    expect(uiCard).toBeDefined();
    expect(uiCard!.data.status).toBe("done");
  });

  it("执行失败：不产生业务卡，调用链卡保留报错", async () => {
    const failing: HarnessTool = {
      ...UIMetricChartTool,
      name: "ui_metric_chart",
      execute: async () => {
        throw new Error("boom");
      },
    };
    const { cards } = await runStep(failing, "ui_metric_chart", {
      title: "QPS",
      chartType: "line",
      series: [{ label: "10:00", value: 3 }],
    });
    const callCard = cards.find((c) => c.id === "call-call-dual-1");
    expect(callCard).toBeDefined();
    expect(callCard!.data.status).toBe("error");
    expect(cards.some((c) => c.type === "ui")).toBe(false);
  });
});
