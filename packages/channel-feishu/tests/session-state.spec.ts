import { describe, expect, it } from "vitest";
import { SessionState } from "../src/session-state.js";
import type { StreamEvent } from "../src/api-client.js";

function toolResult(toolName: string, args: Record<string, unknown>, status: "done" | "error" = "done"): StreamEvent {
  return { type: "tool_call_result", toolName, args, status };
}

describe("SessionState", () => {
  it("改动文件清单只收 fs_* 成功动作", () => {
    const s = new SessionState();
    s.observe(toolResult("fs_edit", { path: "a.ts" }));
    s.observe(toolResult("fs_write", { path: "b.md" }));
    s.observe(toolResult("bash_run", { command: "echo hi" }));
    s.observe(toolResult("fs_edit", { path: "err.ts" }, "error"));
    const snap = s.snapshot();
    expect([...snap.changedPaths]).toEqual(["a.ts", "b.md"]);
  });

  it("recentActions 上限 20、新在上", () => {
    const s = new SessionState();
    for (let i = 0; i < 25; i++) s.observe(toolResult("bash_run", { command: `cmd-${i}` }));
    const snap = s.snapshot();
    expect(snap.recentActions).toHaveLength(20);
    expect(snap.recentActions[0].summary).toBe("cmd-24");
  });

  it("usage 累计、suspended/resumed 翻转、turn_end 计数", () => {
    const s = new SessionState();
    s.observe({ type: "usage", totalTokens: 100, totalCost: 0.1 });
    s.observe({ type: "usage", totalTokens: 50, totalCost: 0.05 });
    s.observe({ type: "text_delta", delta: "你好" });
    s.observe({ type: "suspended" });
    s.observe({ type: "resumed" });
    s.observe({ type: "turn_end" });
    const snap = s.snapshot();
    expect(snap.totalTokens).toBe(150);
    expect(snap.totalCost).toBeCloseTo(0.15);
    expect(snap.lastReplyTail).toBe("你好");
    expect(snap.suspended).toBe(false);
    expect(snap.turnCount).toBe(1);
  });

  it("renderOutput 含摘要与改动清单；空态返回 null", () => {
    const s = new SessionState();
    expect(s.renderOutput()).toBeNull();
    s.observe({ type: "text_delta", delta: "结论：已完成重构。" });
    s.observe(toolResult("fs_edit", { path: "src/x.ts" }));
    const out = s.renderOutput();
    expect(out).toContain("已完成重构");
    expect(out).toContain("src/x.ts");
    expect(out).toContain("改动文件");
  });
});
