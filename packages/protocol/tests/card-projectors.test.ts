/**
 * 引擎卡片投影器契约（统一 UI 卡片投影 · T1）
 */
import { describe, it, expect, afterEach } from "vitest";
import {
  projectToolCard,
  registerToolProjector,
  unregisterToolProjector,
  type ToolCardProjectContext,
} from "../src/card-projectors.js";

const ctxOf = (over: Partial<ToolCardProjectContext> = {}): ToolCardProjectContext => ({
  toolCallId: "call-1",
  args: { command: "pnpm test" },
  isError: false,
  ...over,
});

afterEach(() => {
  unregisterToolProjector("custom_tool");
});

describe("projectToolCard", () => {
  it("bash_run 成功：投影为 ui_terminal_log 结构化载荷（含执行环境）", () => {
    const out = projectToolCard(
      "bash_run",
      { command: "pnpm test", stdout: "42 passed", stderr: "", exitCode: 0 },
      ctxOf({ enforcement: "seatbelt", durationMs: 120 })
    );
    expect(out?.rendered).toBe(true);
    expect(out?.component).toBe("ui_terminal_log");
    expect(out?.props).toMatchObject({
      command: "pnpm test",
      stdout: "42 passed",
      exitCode: 0,
      status: "done",
      enforcement: "seatbelt",
    });
  });

  it("bash_run 非零退出码或沙箱拒绝：status=error 且透传 hint", () => {
    const failed = projectToolCard(
      "bash_run",
      { stdout: "", stderr: "boom", exitCode: 2 },
      ctxOf()
    );
    expect(failed?.props?.status).toBe("error");

    const refused = projectToolCard(
      "bash_run",
      { stdout: "", stderr: "probe failed", exitCode: -1, sandboxRefused: true, hint: "勿绕过" },
      ctxOf()
    );
    expect(refused?.props).toMatchObject({ status: "error", sandboxRefused: true, hint: "勿绕过" });
  });

  it("fs_edit：从 args 提取 fileName / oldText / newText", () => {
    const out = projectToolCard(
      "fs_edit",
      { success: true, replaced: 1 },
      ctxOf({ args: { filePath: "src/a.ts", oldString: "const a = 1", newString: "const a = 2" } })
    );
    expect(out?.component).toBe("ui_code_diff");
    expect(out?.props).toEqual({
      fileName: "src/a.ts",
      oldText: "const a = 1",
      newText: "const a = 2",
      layout: "unified",
    });
  });

  it("未注册投影器的工具返回 null；已 rendered 的结果原样透传；支持自定义投影器注册", () => {
    expect(projectToolCard("unknown_tool", { foo: 1 }, ctxOf())).toBeNull();
    const rendered = { rendered: true as const, component: "ui_metric_chart", props: { series: [] } };
    expect(projectToolCard("ui_metric_chart", rendered, ctxOf())).toBe(rendered);

    registerToolProjector("custom_tool", (res) => ({
      rendered: true,
      component: "ui_deploy_status",
      props: { ok: Boolean(res) },
    }));
    expect(projectToolCard("custom_tool", { ok: true }, ctxOf())?.component).toBe("ui_deploy_status");
  });

  it("HITL 驳回/超时信封（approved:false）不投影——命令从未运行，不能渲染成成功终端卡", () => {
    expect(
      projectToolCard("bash_run", { approved: false, reason: "timeout" }, ctxOf({ args: { command: "rm -rf build" } }))
    ).toBeNull();
    expect(
      projectToolCard("fs_edit", { approved: false }, ctxOf({ args: { filePath: "a.ts" } }))
    ).toBeNull();
  });
});
