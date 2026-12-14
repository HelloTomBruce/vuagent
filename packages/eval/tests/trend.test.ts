import { describe, expect, it, beforeEach } from "vitest";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { appendTrend } from "../src/report.js";
import type { SuiteSummary } from "../src/report.js";

/** 最小 summary 构造（appendTrend 只消费汇总字段） */
function summaryOf(suite: string, passRate: number, failedIds: string[] = []): SuiteSummary {
  return {
    suite,
    model: "env",
    startedAt: new Date("2026-01-01T00:00:00Z").toISOString(),
    finishedAt: new Date("2026-01-01T00:05:00Z").toISOString(),
    total: 3,
    passed: Math.round(passRate * 3),
    passRate,
    avgSteps: 2.5,
    avgTokens: 1234.6,
    avgDurationMs: 567.8,
    failedIds,
  };
}

describe("appendTrend（夜间趋势，P2）", () => {
  let file: string;
  beforeEach(async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "vua-trend-"));
    file = path.join(dir, "trend.jsonl");
  });

  it("追加一行 JSONL：字段齐 + 数值取整（人读口径）", async () => {
    await appendTrend(file, summaryOf("core", 2 / 3, ["b"]));
    const lines = (await readFile(file, "utf-8")).trim().split("\n");
    expect(lines).toHaveLength(1);
    const row = JSON.parse(lines[0]!) as Record<string, unknown>;
    expect(row.suite).toBe("core");
    expect(row.passRate).toBe(0.6667);
    expect(row.avgTokens).toBe(1235); // Math.round
    expect(row.failedIds).toEqual(["b"]);
  });

  it("多次 run 逐行追加（趋势 = 按行对比）", async () => {
    await appendTrend(file, summaryOf("core", 1));
    await appendTrend(file, summaryOf("core", 0.5, ["a", "c"]));
    const lines = (await readFile(file, "utf-8")).trim().split("\n");
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[1]!).passRate).toBe(0.5);
  });
});
