/**
 * 表单终态判定（form-outcome.ts，对齐 approval-outcome.ts 单一事实源模式）。
 *
 * 覆盖两类写入形状 × 三类终态：
 * - resumed 载荷（server ActionResponse）：{ envelope.kind, reason }
 * - 乐观信封本体（submitAction）：{ kind:"submit", values } / { kind:"cancel", reason }
 * 以及：executing → undefined；error ≠ 终态回执；不可信入参不抛错。
 */
import { describe, it, expect } from "vitest";
import { readFormOutcome } from "../src/runtime/form-outcome";

describe("readFormOutcome（表单终态单一事实源）", () => {
  it("executing 态无回执（表单可交互）", () => {
    expect(readFormOutcome("executing", { kind: "submit" })).toBeUndefined();
    expect(readFormOutcome("streaming", undefined)).toBeUndefined();
  });

  it("resumed 载荷：envelope.kind submit / cancel + ActionHub 真实超时形状", () => {
    // server ActionHub 挂起超时：reason:"timeout"（action-hub.ts:146）
    expect(readFormOutcome("done", { envelope: undefined, reason: "timeout" })).toBe("timeout");
    // abortAction：reason:"aborted"（action-hub.ts:232）呈现为 cancelled
    expect(readFormOutcome("done", { reason: "aborted" })).toBe("cancelled");
    // resumed 提交：envelope.kind = "submit"
    expect(
      readFormOutcome("done", { envelope: { kind: "submit", values: { note: "CHG-1" } } }),
    ).toBe("submitted");
    // resumed 放弃：envelope.kind = "cancel"
    expect(readFormOutcome("done", { envelope: { kind: "cancel" } })).toBe("cancelled");
  });

  it("乐观信封本体：kind submit / cancel", () => {
    expect(readFormOutcome("done", { kind: "submit", values: { note: "x" } })).toBe("submitted");
    expect(readFormOutcome("done", { kind: "cancel", reason: "改天" })).toBe("cancelled");
  });

  it("cancel 优先级最高：与 timeout 形状并存时不误报", () => {
    expect(readFormOutcome("done", { kind: "cancel", reason: "timeout" })).toBe("cancelled");
    expect(readFormOutcome("done", { status: "timeout", reason: "aborted" })).toBe("cancelled");
  });

  it("防御性兼容位：status / props.status 字段路径", () => {
    expect(readFormOutcome("done", { status: "submitted" })).toBe("submitted");
    expect(readFormOutcome("done", { status: "timeout" })).toBe("timeout");
    expect(readFormOutcome("done", { props: { status: "cancelled" } })).toBe("cancelled");
  });

  it("工具执行失败 ≠ 终态回执：error 态不折叠表单", () => {
    expect(readFormOutcome("error", { reason: "timeout" })).toBeUndefined();
  });

  it("不可信入参：null / 数组 / 字符串 / 空对象回落 undefined 而不抛错", () => {
    expect(readFormOutcome("done", null)).toBeUndefined();
    expect(readFormOutcome("done", ["submit"])).toBeUndefined();
    expect(readFormOutcome("done", "not-an-object")).toBeUndefined();
    expect(readFormOutcome("done", {})).toBeUndefined();
  });
});
