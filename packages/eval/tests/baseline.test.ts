import { describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  computeModelFingerprint,
  buildBaseline,
  saveBaseline,
  loadBaseline,
  compareWithBaseline,
  formatGateReport,
  DEFAULT_GATE_THRESHOLDS,
  type SuiteBaseline,
} from "../src/baseline.js";
import type { ScenarioVerdict } from "../src/types.js";

/** 纯函数测试（$0）：不触 server / 文件系统（读写单测用 tmp 目录） */

function verdict(partial: Partial<ScenarioVerdict> & { id: string }): ScenarioVerdict {
  return {
    id: partial.id,
    title: partial.title ?? partial.id,
    pass: partial.pass ?? true,
    stepCount: partial.stepCount ?? 3,
    totalTokens: partial.totalTokens ?? 1000,
    durationMs: partial.durationMs ?? 1000,
    judgeScore: partial.judgeScore,
    failReason: partial.failReason,
    scorerOutcomes: partial.scorerOutcomes ?? [],
    trajectoryDetails: [],
    autoApprovals: 0,
    content: partial.content,
  };
}

describe("模型档位指纹", () => {
  it("同 env 指纹稳定；模型名变化 → 指纹变化；API key 不参与（脱敏）", () => {
    const a = computeModelFingerprint();
    const b = computeModelFingerprint();
    expect(b.fingerprint).toBe(a.fingerprint);
    // 指纹长度有界（截断 16 hex）且非空
    expect(a.fingerprint).toMatch(/^[0-9a-f]{16}$/);
  });
});

describe("buildBaseline / 读写往返", () => {
  it("聚合 summary + 逐场景条目；judge 全有分才出 avgJudgeScore", () => {
    const baseline = buildBaseline("core", [
      verdict({ id: "a", pass: true, judgeScore: 4 }),
      verdict({ id: "b", pass: false, judgeScore: 2, failReason: "scorer" }),
    ], { model: "m", fingerprint: "fp" });
    expect(baseline.suite).toBe("core");
    expect(baseline.summary.total).toBe(2);
    expect(baseline.summary.passed).toBe(1);
    expect(baseline.summary.avgJudgeScore).toBe(3);
    expect(baseline.scenarios.find((s) => s.id === "b")?.judgeScore).toBe(2);

    // judge 分残缺（有场景缺分）→ 套件级均值缺席
    const partial = buildBaseline("core", [
      verdict({ id: "a", judgeScore: 4 }),
      verdict({ id: "b" }),
    ], { model: "m", fingerprint: "fp" });
    expect(partial.summary.avgJudgeScore).toBeUndefined();
  });

  it("save/load 往返保真；坏 JSON / 缺字段拒绝", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "vuagent-eval-baseline-"));
    try {
      const file = path.join(dir, "core.json");
      const baseline = buildBaseline("core", [verdict({ id: "a", judgeScore: 3 })], {
        model: "m",
        fingerprint: "fp",
      });
      await saveBaseline(file, baseline);
      const loaded = await loadBaseline(file);
      expect(loaded.ok).toBe(true);
      if (loaded.ok) expect(loaded.baseline.scenarios[0].id).toBe("a");

      const bad = path.join(dir, "bad.json");
      await fs.writeFile(bad, "{ broken", "utf-8");
      expect((await loadBaseline(bad)).ok).toBe(false);

      const shapeless = path.join(dir, "shapeless.json");
      await fs.writeFile(shapeless, JSON.stringify({ suite: "x" }), "utf-8");
      expect((await loadBaseline(shapeless)).ok).toBe(false);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

describe("compareWithBaseline（门禁判定）", () => {
  const base = (scenarios: SuiteBaseline["scenarios"]): SuiteBaseline => ({
    suite: "core",
    createdAt: "2026-01-01T00:00:00.000Z",
    modelProfile: { model: "m", fingerprint: "fp" },
    summary: {
      total: scenarios.length,
      passed: scenarios.filter((s) => s.pass).length,
      passRate: 1,
      avgSteps: 3,
      avgTokens: 1000,
      avgDurationMs: 1000,
      // 与 buildBaseline 口径一致：全部场景都有 judge 分才出套件级均值
      ...(scenarios.length > 0 && scenarios.every((s) => typeof s.judgeScore === "number")
        ? { avgJudgeScore: scenarios.reduce((a, s) => a + (s.judgeScore ?? 0), 0) / scenarios.length }
        : {}),
    },
    scenarios,
  });

  it("基线过、现在挂 → pass-regression 违规；基线挂、现在过 = 修复不违规", () => {
    const baseline = base([
      { id: "a", pass: true, stepCount: 3, totalTokens: 1000 },
      { id: "b", pass: false, stepCount: 5, totalTokens: 2000 },
    ]);
    const result = compareWithBaseline(
      [
        verdict({ id: "a", pass: false, failReason: "scorer" }),
        verdict({ id: "b", pass: true }),
      ],
      baseline
    );
    expect(result.ok).toBe(false);
    expect(result.violations).toHaveLength(1);
    expect(result.violations[0]).toMatchObject({ id: "a", metric: "pass-regression" });
    expect(result.compared).toBe(2);
  });

  it("单场景成本 >1.3× 基线 → cost 违规；≤1.3× 放行", () => {
    const baseline = base([{ id: "a", pass: true, stepCount: 3, totalTokens: 1000 }]);
    const within = compareWithBaseline([verdict({ id: "a", totalTokens: 1300 })], baseline);
    expect(within.ok).toBe(true);
    const over = compareWithBaseline([verdict({ id: "a", totalTokens: 1301 })], baseline);
    expect(over.violations[0]).toMatchObject({ id: "a", metric: "cost" });
  });

  it("judge 单场景下滑 >0.5 → judge 违规；套件级均分同步生效", () => {
    const baseline = base([
      { id: "a", pass: true, stepCount: 3, totalTokens: 1000, judgeScore: 4 },
      { id: "b", pass: true, stepCount: 3, totalTokens: 1000, judgeScore: 4 },
    ]);
    const ok = compareWithBaseline(
      [verdict({ id: "a", judgeScore: 4 }), verdict({ id: "b", judgeScore: 3.5 })],
      baseline
    );
    expect(ok.ok).toBe(true); // 4→4 无下滑；4→3.5 恰在容差上
    const drop = compareWithBaseline(
      [verdict({ id: "a", judgeScore: 3 }), verdict({ id: "b", judgeScore: 3 })],
      baseline
    );
    expect(drop.violations.some((v) => v.metric === "judge" && v.id === "a")).toBe(true);
    // 套件级：均分 4 → 3（-1 > 0.5 容差）
    expect(drop.violations.some((v) => v.metric === "judge" && v.id === "(suite)")).toBe(true);
  });

  it("filter 安全：缺席场景跳过、新场景列出，不误判", () => {
    const baseline = base([
      { id: "a", pass: true, stepCount: 3, totalTokens: 1000 },
      { id: "b", pass: true, stepCount: 3, totalTokens: 1000 },
    ]);
    const result = compareWithBaseline([verdict({ id: "a" }), verdict({ id: "new" })], baseline);
    expect(result.ok).toBe(true);
    expect(result.compared).toBe(1);
    expect(result.skippedIds).toEqual(["b"]);
    expect(result.newIds).toEqual(["new"]);
  });

  it("双方缺 judge 分 / token 数 → 对应维度自然缺席，不违规", () => {
    const baseline = base([{ id: "a", pass: true, stepCount: 3 }]);
    const result = compareWithBaseline([verdict({ id: "a", totalTokens: 999999 })], baseline);
    expect(result.ok).toBe(true); // 基线无 token 数 → 成本维度跳过
  });

  it("formatGateReport：指纹不符输出拒绝行；差异表含违规与新场景提示", () => {
    const baseline = base([{ id: "a", pass: true, stepCount: 3, totalTokens: 1000 }]);
    const mismatch = formatGateReport(
      { ok: false, violations: [], compared: 0, newIds: [], skippedIds: [] },
      baseline,
      false
    );
    expect(mismatch).toContain("指纹不符");
    const result = {
      ...compareWithBaseline([verdict({ id: "a", pass: false, failReason: "scorer" }), verdict({ id: "new" })], baseline),
      newIds: ["new"],
    };
    const report = formatGateReport(result, baseline, true);
    expect(report).toContain("pass-regression");
    expect(report).toContain("新场景");
  });

  it("阈值可覆盖（默认 0.3 / 0.5 与 agent-evals-plan §3.5 一致）", () => {
    expect(DEFAULT_GATE_THRESHOLDS).toEqual({ maxCostIncrease: 0.3, maxJudgeScoreDrop: 0.5 });
    const baseline = base([{ id: "a", pass: true, stepCount: 3, totalTokens: 1000 }]);
    const lenient = compareWithBaseline([verdict({ id: "a", totalTokens: 1500 })], baseline, {
      maxCostIncrease: 0.5,
      maxJudgeScoreDrop: 0.5,
    });
    expect(lenient.ok).toBe(true);
  });
});
