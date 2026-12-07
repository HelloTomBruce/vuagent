/**
 * 审批终态判定（approval-outcome.ts，v0.14 评审修复 O1/O2）。
 *
 * 覆盖两类写入形状 × 四类语义：
 * - resumed 载荷（server ActionResponse）：{ approved, reason, note, envelope.kind }
 * - 乐观信封本体（submitAction）：{ kind:"submit", values:{ approved, note } } / { kind:"cancel" }
 * 以及：executing → pending；工具执行失败（status=error）→ error（不并入 denied）。
 */
import { describe, it, expect } from "vitest";
import { readApprovalOutcome } from "../src/runtime/approval-outcome";

describe("readApprovalOutcome（审批终态单一事实源）", () => {
  it("executing 态恒为 pending（挂起中，卡片可交互）", () => {
    expect(readApprovalOutcome("executing", { approved: true })).toEqual({ status: "pending" });
  });

  it("resumed 载荷：approved / denied / cancel / timeout", () => {
    expect(readApprovalOutcome("done", { approved: true })).toEqual({ status: "approved" });
    expect(readApprovalOutcome("done", { approved: false, reason: "太危险" })).toEqual({
      status: "denied",
      reason: "太危险",
    });
    expect(readApprovalOutcome("done", { envelope: { kind: "cancel" } })).toEqual({
      status: "cancelled",
    });
    // server 真实超时形状：approved:false + reason:"timeout"
    expect(readApprovalOutcome("done", { approved: false, reason: "timeout" })).toEqual({
      status: "denied",
      reason: "timeout",
    });
  });

  it("乐观信封本体：submit.values.approved / cancel", () => {
    expect(
      readApprovalOutcome("done", { kind: "submit", values: { approved: true } })
    ).toEqual({ status: "approved" });
    expect(
      readApprovalOutcome("done", { kind: "submit", values: { approved: false, note: "先别发" } })
    ).toEqual({ status: "denied", reason: "先别发" });
    expect(readApprovalOutcome("done", { kind: "cancel", reason: "改天" })).toEqual({
      status: "cancelled",
      reason: "改天",
    });
  });

  it("工具执行失败 ≠ 用户拒绝：status=error 独立终态（O2）", () => {
    expect(readApprovalOutcome("error", undefined)).toEqual({ status: "error" });
    expect(readApprovalOutcome("error", { reason: "ENOENT" })).toEqual({
      status: "error",
      reason: "ENOENT",
    });
    // 但明确的用户决策优先：批准后执行失败仍呈现 approved（决策已发生）
    expect(readApprovalOutcome("error", { approved: true })).toEqual({ status: "approved" });
  });

  it("不可信入参：null / 字符串 / 空对象回落 pending 而不抛错", () => {
    expect(readApprovalOutcome("done", null)).toEqual({ status: "pending" });
    expect(readApprovalOutcome("done", "not-an-object")).toEqual({ status: "pending" });
    expect(readApprovalOutcome("done", {})).toEqual({ status: "pending" });
  });
});
