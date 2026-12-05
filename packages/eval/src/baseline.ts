import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ScenarioVerdict } from "./types.js";

/**
 * 基线与门禁（agent-evals-plan.md §3.5 / v0.14-plan.md §2.1）。
 *
 * 基线是受控工程资产：进库、走 PR 评审——「行为不回退」这条架构约束
 * 从人工评审变成可执行断言（fitness function）。`--update-baseline`
 * 产生 PR diff，评审人可见「基线为什么变」（审计入口）。
 *
 * 全模块纯函数（fs 读写除外）：对比逻辑可 $0 单测，不触 runner 状态。
 */

// ==========================================
// 基线形态
// ==========================================
export interface BaselineScenarioEntry {
  id: string;
  pass: boolean;
  stepCount: number;
  totalTokens?: number;
  durationMs?: number;
  judgeScore?: number;
}

export interface SuiteBaseline {
  suite: string;
  createdAt: string;
  /** 模型档位指纹：跨档位对比无意义，指纹不符直接拒绝（不静默放行） */
  modelProfile: { model: string; fingerprint: string };
  summary: {
    total: number;
    passed: number;
    passRate: number;
    avgSteps: number;
    avgTokens: number;
    avgDurationMs: number;
    /** 仅当套件带 judge 且全部场景有分时存在 */
    avgJudgeScore?: number;
  };
  scenarios: BaselineScenarioEntry[];
}

// ==========================================
// 模型档位指纹
// ==========================================
/**
 * 档位指纹 = sha256(baseUrl | 模型名 | judge 模型名)。
 * 只影响「本轮跑分与基线是否可比」；凭证（API key）永不参与——脱敏纪律。
 * 模型名明文留在 modelProfile.model（人读），指纹只用于机械比对。
 */
export function computeModelFingerprint(): { model: string; fingerprint: string } {
  const model = process.env.DEFAULT_MODEL || "gpt-4o";
  const parts = [
    process.env.OPENAI_BASE_URL || "https://api.openai.com/v1",
    model,
    process.env.EVAL_JUDGE_MODEL || "",
  ];
  const fingerprint = createHash("sha256").update(parts.join("|")).digest("hex").slice(0, 16);
  return { model, fingerprint };
}

// ==========================================
// 基线构建
// ==========================================
export function buildBaseline(
  suiteId: string,
  verdicts: ScenarioVerdict[],
  modelProfile: { model: string; fingerprint: string }
): SuiteBaseline {
  const n = verdicts.length || 1;
  const passed = verdicts.filter((v) => v.pass).length;
  const judgeScores = verdicts
    .map((v) => v.judgeScore)
    .filter((s): s is number => typeof s === "number");
  const hasFullJudge = judgeScores.length === verdicts.length && verdicts.length > 0;
  return {
    suite: suiteId,
    createdAt: new Date().toISOString(),
    modelProfile,
    summary: {
      total: verdicts.length,
      passed,
      passRate: passed / n,
      avgSteps: verdicts.reduce((a, v) => a + v.stepCount, 0) / n,
      avgTokens: verdicts.reduce((a, v) => a + (v.totalTokens ?? 0), 0) / n,
      avgDurationMs: verdicts.reduce((a, v) => a + (v.durationMs ?? 0), 0) / n,
      ...(hasFullJudge
        ? { avgJudgeScore: judgeScores.reduce((a, s) => a + s, 0) / judgeScores.length }
        : {}),
    },
    scenarios: verdicts.map((v) => ({
      id: v.id,
      pass: v.pass,
      stepCount: v.stepCount,
      ...(v.totalTokens !== undefined ? { totalTokens: v.totalTokens } : {}),
      ...(v.durationMs !== undefined ? { durationMs: v.durationMs } : {}),
      ...(v.judgeScore !== undefined ? { judgeScore: v.judgeScore } : {}),
    })),
  };
}

// ==========================================
// 基线读写（fs 薄壳，路径由 CLI 决定）
// ==========================================
export async function saveBaseline(baselinePath: string, baseline: SuiteBaseline): Promise<void> {
  await mkdir(path.dirname(baselinePath), { recursive: true });
  await writeFile(baselinePath, JSON.stringify(baseline, null, 2) + "\n", "utf-8");
}

export async function loadBaseline(
  baselinePath: string
): Promise<{ ok: true; baseline: SuiteBaseline } | { ok: false; error: string }> {
  let text: string;
  try {
    text = await readFile(baselinePath, "utf-8");
  } catch {
    return { ok: false, error: `基线文件不存在: ${baselinePath}（先 --save-baseline 生成）` };
  }
  try {
    const baseline = JSON.parse(text) as SuiteBaseline;
    if (
      typeof baseline !== "object" ||
      baseline === null ||
      typeof baseline.suite !== "string" ||
      !Array.isArray(baseline.scenarios) ||
      typeof baseline.modelProfile?.fingerprint !== "string"
    ) {
      return { ok: false, error: `基线文件形态不合法: ${baselinePath}` };
    }
    return { ok: true, baseline };
  } catch (e) {
    return { ok: false, error: `基线 JSON 解析失败: ${e instanceof Error ? e.message : String(e)}` };
  }
}

// ==========================================
// 门禁对比（阈值：agent-evals-plan.md §3.5）
// ==========================================
/** 默认阈值：均成本上涨 ≤30%、judge 均分下降 ≤0.5（完成率按场景级回归判定） */
export interface GateThresholds {
  maxCostIncrease: number; // 0.3
  maxJudgeScoreDrop: number; // 0.5
}

export const DEFAULT_GATE_THRESHOLDS: GateThresholds = {
  maxCostIncrease: 0.3,
  maxJudgeScoreDrop: 0.5,
};

export interface GateViolation {
  /** 场景 id；聚合指标为 "(suite)" */
  id: string;
  metric: "pass-regression" | "cost" | "judge";
  baseline: string;
  current: string;
  detail: string;
}

export interface GateResult {
  ok: boolean;
  violations: GateViolation[];
  /** 参与对比的场景数（当前 ∩ 基线） */
  compared: number;
  /** 当前有、基线无（新场景：无锚点，列出供人工确认） */
  newIds: string[];
  /** 基线有、当前无（--filter 部分跑：跳过对比） */
  skippedIds: string[];
}

/**
 * 门禁对比（filter 安全）：全部指标只在「当前 ∩ 基线」的场景集合上计算——
 * `--filter` 部分跑不会因缺席场景误判；场景级判定比聚合完成率更细：
 * 基线过、现在挂 = 回归；基线挂、现在过 = 修复（不进违规，但报告可见）。
 */
export function compareWithBaseline(
  verdicts: ScenarioVerdict[],
  baseline: SuiteBaseline,
  thresholds: GateThresholds = DEFAULT_GATE_THRESHOLDS
): GateResult {
  const baselineById = new Map(baseline.scenarios.map((s) => [s.id, s]));
  const violations: GateViolation[] = [];
  const newIds: string[] = [];
  const currentIds = new Set(verdicts.map((v) => v.id));
  const skippedIds = baseline.scenarios.map((s) => s.id).filter((id) => !currentIds.has(id));

  const paired: Array<{ cur: ScenarioVerdict; base: BaselineScenarioEntry }> = [];
  for (const v of verdicts) {
    const base = baselineById.get(v.id);
    if (!base) {
      newIds.push(v.id);
      continue;
    }
    paired.push({ cur: v, base });

    // 1) 完成回归（绝对判定：基线过、现在挂即违规，非确定性抖动由场景自身
    //    的确定性断言口径吸收——judge 不参与 pass，详见 agent-evals-plan §2）
    if (base.pass && !v.pass) {
      violations.push({
        id: v.id,
        metric: "pass-regression",
        baseline: "pass",
        current: `fail（${v.failReason ?? "scorer"}）`,
        detail: `场景 ${v.id} 基线通过、本轮失败`,
      });
    }

    // 2) 单场景成本暴涨（> (1+maxCostIncrease)×基线；双方都有 token 数才比）
    if (base.totalTokens !== undefined && v.totalTokens !== undefined && base.totalTokens > 0) {
      const ratio = v.totalTokens / base.totalTokens;
      if (ratio > 1 + thresholds.maxCostIncrease) {
        violations.push({
          id: v.id,
          metric: "cost",
          baseline: `${base.totalTokens} tokens`,
          current: `${v.totalTokens} tokens`,
          detail: `场景 ${v.id} 成本 ${ratio.toFixed(2)}× 基线（阈值 ${(1 + thresholds.maxCostIncrease).toFixed(2)}×）`,
        });
      }
    }

    // 3) judge 单场景下滑（双方都有分才比）
    if (base.judgeScore !== undefined && v.judgeScore !== undefined) {
      if (v.judgeScore < base.judgeScore - thresholds.maxJudgeScoreDrop) {
        violations.push({
          id: v.id,
          metric: "judge",
          baseline: `${base.judgeScore}/5`,
          current: `${v.judgeScore}/5`,
          detail: `场景 ${v.id} judge 分下滑超容差 ${thresholds.maxJudgeScoreDrop}`,
        });
      }
    }
  }

  // 4) 聚合 judge 均分（套件级视角；基线无 judge 分则跳过——judge 是增量能力）
  if (
    baseline.summary.avgJudgeScore !== undefined &&
    paired.length > 0 &&
    paired.every((p) => typeof p.cur.judgeScore === "number")
  ) {
    const curAvg = paired.reduce((a, p) => a + (p.cur.judgeScore ?? 0), 0) / paired.length;
    if (curAvg < baseline.summary.avgJudgeScore - thresholds.maxJudgeScoreDrop) {
      violations.push({
        id: "(suite)",
        metric: "judge",
        baseline: `${baseline.summary.avgJudgeScore.toFixed(2)}/5`,
        current: `${curAvg.toFixed(2)}/5`,
        detail: `judge 均分下滑超容差 ${thresholds.maxJudgeScoreDrop}`,
      });
    }
  }

  return {
    ok: violations.length === 0,
    violations,
    compared: paired.length,
    newIds,
    skippedIds,
  };
}

/** 门禁差异表（stdout 人读，修复或显式 --update-baseline 前先看这里） */
export function formatGateReport(
  result: GateResult,
  baseline: SuiteBaseline,
  fingerprintMatch: boolean
): string {
  const lines: string[] = [];
  if (!fingerprintMatch) {
    lines.push(
      `✗ 模型档位指纹不符（基线 ${baseline.modelProfile.model}/${baseline.modelProfile.fingerprint}）——跨档位对比无意义，拒绝门禁`
    );
    return lines.join("\n");
  }
  lines.push(
    `门禁对比（基线 ${baseline.suite} @ ${baseline.createdAt.slice(0, 10)}）：${result.compared} 场景参与`
  );
  for (const v of result.violations) {
    lines.push(`✗ [${v.id}] ${v.metric}: ${v.baseline} → ${v.current} · ${v.detail}`);
  }
  if (result.newIds.length > 0) lines.push(`· 新场景（无基线，跳过对比）: ${result.newIds.join(", ")}`);
  if (result.skippedIds.length > 0)
    lines.push(`· 基线场景本轮缺席（--filter 部分跑，跳过对比）: ${result.skippedIds.join(", ")}`);
  if (result.ok) lines.push("✓ 无回归违规");
  return lines.join("\n");
}
