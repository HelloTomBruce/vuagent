import { appendFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ScenarioVerdict } from "./types.js";

/** 汇总指标（报告头 + stdout 人读摘要共用同一口径） */
export interface SuiteSummary {
  suite: string;
  model: string;
  startedAt: string;
  finishedAt: string;
  total: number;
  passed: number;
  passRate: number;
  avgSteps: number;
  avgTokens: number;
  avgDurationMs: number;
  failedIds: string[];
}

export function summarize(
  suiteId: string,
  verdicts: ScenarioVerdict[],
  startedAt: Date
): SuiteSummary {
  const passed = verdicts.filter((v) => v.pass).length;
  const n = verdicts.length || 1;
  return {
    suite: suiteId,
    model: "env",
    startedAt: startedAt.toISOString(),
    finishedAt: new Date().toISOString(),
    total: verdicts.length,
    passed,
    passRate: passed / n,
    avgSteps: verdicts.reduce((a, v) => a + v.stepCount, 0) / n,
    avgTokens: verdicts.reduce((a, v) => a + (v.totalTokens ?? 0), 0) / n,
    avgDurationMs: verdicts.reduce((a, v) => a + (v.durationMs ?? 0), 0) / n,
    failedIds: verdicts.filter((v) => !v.pass).map((v) => v.id),
  };
}

/** stdout 人读摘要（对齐总纲 §四 的形态） */
export function formatSummary(summary: SuiteSummary, verdicts: ScenarioVerdict[]): string {
  const lines = [
    `Suite: ${summary.suite} (${summary.total} 场景) · 模型档: ${summary.model}`,
    `完成任务率 ${summary.passed}/${summary.total} (${Math.round(summary.passRate * 100)}%) · ` +
      `均步数 ${summary.avgSteps.toFixed(1)} · 均成本 ${Math.round(summary.avgTokens)} tokens · ` +
      `均时长 ${(summary.avgDurationMs / 1000).toFixed(1)}s`,
  ];
  for (const v of verdicts) {
    const mark = v.pass ? "✓" : `✗ fail（${v.failReason ?? "scorer"}）`;
    lines.push(`${mark} ${v.id} — ${v.stepCount} 步 · ${v.totalTokens ?? "?"} tokens`);
    for (const d of v.trajectoryDetails) lines.push(`    · ${d}`);
    for (const o of v.scorerOutcomes.filter((x) => !x.passed)) {
      for (const d of o.details) lines.push(`    · ${d}`);
    }
  }
  return lines.join("\n");
}

/** 报告落盘（runs/<ts>-<suite>/：report.jsonl 明细 + summary.json 汇总） */
export async function writeReports(
  runsRoot: string,
  summary: SuiteSummary,
  verdicts: ScenarioVerdict[]
): Promise<{ jsonlPath: string; summaryPath: string }> {
  const dir = path.join(runsRoot, `${summary.startedAt.replace(/[:.]/g, "-")}-${summary.suite}`);
  await mkdir(dir, { recursive: true });
  const jsonlPath = path.join(dir, "report.jsonl");
  const summaryPath = path.join(dir, "summary.json");
  await writeFile(jsonlPath, verdicts.map((v) => JSON.stringify(v)).join("\n") + "\n", "utf-8");
  await writeFile(summaryPath, JSON.stringify(summary, null, 2), "utf-8");
  return { jsonlPath, summaryPath };
}

/**
 * 趋势追加（P2 / agent-evals-plan.md §4）：每次 run 向 trend.jsonl 追加一行
 * 摘要（时间/套件/通过率/均步数/均成本）。**记录非门禁**——基线更新永远是
 * 人工决策（--save-baseline 走 PR diff）；趋势文件供夜间 run 的人读对比。
 * 文件放 runs 目录（evals/runs/trend.jsonl）——随 CI artifact 上传留存。
 */
export async function appendTrend(trendFile: string, summary: SuiteSummary): Promise<void> {
  const line = JSON.stringify({
    at: summary.finishedAt,
    suite: summary.suite,
    model: summary.model,
    passRate: Number(summary.passRate.toFixed(4)),
    total: summary.total,
    passed: summary.passed,
    failedIds: summary.failedIds,
    avgSteps: Number(summary.avgSteps.toFixed(2)),
    avgTokens: Math.round(summary.avgTokens),
    avgDurationMs: Math.round(summary.avgDurationMs),
  });
  await appendFile(trendFile, line + "\n", "utf-8");
}
