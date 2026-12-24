import { describe, expect, it } from "vitest";
import { ENVOY_EXIT_CODES, statusForExitCode } from "../src/exit-codes.js";

describe("exit code 语义表（envoy-design.md §4.1）", () => {
  it("六态值与设计文档定稿一致（对外契约，改值需升 specVersion）", () => {
    expect(ENVOY_EXIT_CODES).toEqual({
      COMPLETED: 0,
      FAILED: 1,
      BUDGET_EXHAUSTED: 2,
      APPROVAL_DENIED: 3,
      INVALID_SPEC: 4,
      CANCELLED: 130,
    });
  });

  it.each([
    [0, "completed"],
    [1, "failed"],
    [2, "budget_exhausted"],
    [3, "approval_denied"],
    [4, "failed"],
    [130, "cancelled"],
  ])("exit %i → %s（编排器粗路由）", (code, status) => {
    expect(statusForExitCode(code)).toBe(status);
  });

  it("未知 exit code → null（粗路由无假设）", () => {
    expect(statusForExitCode(42)).toBeNull();
    expect(statusForExitCode(-1)).toBeNull();
  });
});
