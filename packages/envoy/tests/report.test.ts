import { describe, expect, it } from "vitest";
import {
  parseReport,
  serializeReport,
  type EnvoyReport,
} from "../src/report.js";

export function validReport(overrides: Partial<EnvoyReport> = {}): EnvoyReport {
  return {
    reportVersion: "1",
    mission: { title: "fix-login-retry", workspace: "/tmp/repo" },
    status: "completed",
    finishReason: "explicit",
    summary: "修复了登录重试竞态并补了回归测试",
    deliverables: [{ path: "src/auth/retry.ts", kind: "file" }],
    artifacts: [{ path: "src/auth/retry.ts" }],
    sessionId: "sess-1",
    metrics: { steps: 23, tokensIn: 84_000, tokensOut: 5_100, costUsd: 0.31, wallMs: 612_000, toolCalls: 41 },
    policyDecisions: [
      { actionId: "a-1", tool: "bash", decision: "auto", ruleId: "build" },
    ],
    ...overrides,
  };
}

describe("EnvoyReport 契约", () => {
  it("serializeReport 输出单行 JSON + 换行（stdout 按行消费）", () => {
    const line = serializeReport(validReport());
    expect(line.endsWith("\n")).toBe(true);
    expect(line.trimEnd().split("\n")).toHaveLength(1);
  });

  it("序列化 → 解析 round-trip 保真", () => {
    const report = validReport();
    const parsed = parseReport(serializeReport(report));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.report).toEqual(report);
  });

  it.each(["failed", "budget_exhausted", "approval_denied", "cancelled"] as const)(
    "status=%s 合法",
    (status) => {
      const overrides: Partial<EnvoyReport> = { status };
      if (status === "failed") {
        overrides.error = { code: "MODEL_TIMEOUT", message: "模型请求超时" };
        overrides.finishReason = "natural";
      }
      const parsed = parseReport(serializeReport(validReport(overrides)));
      expect(parsed.ok).toBe(true);
    }
  );

  it("非法 status 被拒绝", () => {
    const bad = validReport({ status: "kind_of_ok" as EnvoyReport["status"] });
    const parsed = parseReport(serializeReport(bad));
    expect(parsed.ok).toBe(false);
  });

  it("metrics 缺字段被拒绝（fail-closed，编排器依赖指标做预算归因）", () => {
    const report = validReport();
    delete (report.metrics as Record<string, unknown>).costUsd;
    const parsed = parseReport(serializeReport(report));
    expect(parsed.ok).toBe(false);
  });

  it("非法 JSON 给出可诊断错误而非抛异常", () => {
    const parsed = parseReport("{not json");
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.errors[0]).toContain("不是合法 JSON");
  });

  it("error 字段仅在 failed 语义下由生产方填写（契约层不强制互斥，由执行器保证）", () => {
    // completed 但带 error：契约层允许（前向容忍），执行器侧测试在 TASK-155 补互斥断言
    const parsed = parseReport(serializeReport(validReport({ error: { code: "X", message: "y" } })));
    expect(parsed.ok).toBe(true);
  });
});
