import { describe, expect, it, afterEach } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { prepareWorkspaceFromPristine, runScenario } from "../src/runner.js";
import { summarize, formatSummary, writeReports } from "../src/report.js";
import { EvalMockDriver, type EvalMockStep } from "../tests/helpers/eval-mock-driver.js";
import type { Scenario } from "../src/schema.js";

const cleanups: string[] = [];

afterEach(async () => {
  while (cleanups.length) {
    const dir = cleanups.pop()!;
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

/** 最小 pristine 夹具（普通目录，无 .git——runner 拷贝到 tmp 工作副本） */
async function makeFixture(files: Record<string, string> = {}): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "vuagent-eval-fixture-"));
  cleanups.push(dir);
  const entries: Record<string, string> = { "README.md": "eval fixture\n", ...files };
  for (const [rel, content] of Object.entries(entries)) {
    const full = path.join(dir, rel);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, content, "utf-8");
  }
  return dir;
}

function scenarioOf(id: string, scorers: Scenario["scorers"]): Scenario {
  return {
    id,
    layer: "e2e",
    title: `场景 ${id}`,
    prompt: "完成任务",
    budget: { maxSteps: 8, turnTimeoutMs: 30_000, maxRunTokens: 20_000 },
    approvals: "auto",
    scorers,
    workspace: ".",
  };
}

const textOnly = (text: string): EvalMockStep[][] => [[{ type: "text", text }]];
const echoTool = (id: string, index = 0): EvalMockStep => ({
  type: "tool_call",
  id,
  name: "bash_run",
  arguments: { command: "echo hi" },
  index,
});

describe("评测管道自测（TASK-102，$0）", () => {
  it("场景 A：文本轮 + assertion 命中 + trajectory 无违规 → pass；报告落盘", async () => {
    const fixture = await makeFixture({ "note.txt": "hello eval" });
    const scenario = scenarioOf("pass-case", [
      { type: "assertion", assert: [{ type: "fileContains", path: "note.txt", contains: "hello eval" }] },
    ]);
    const { verdict } = await runScenario(scenario, {
      fixturesRoot: fixture,
      modelDriver: new EvalMockDriver(textOnly("任务完成")),
    });
    expect(verdict.pass).toBe(true);
    expect(verdict.failReason).toBeUndefined();
    expect(verdict.finishReason).toBe("natural");
    expect(verdict.scorerOutcomes[0].passed).toBe(true);
  });

  it("场景 B：assertion 未命中 → fail（scorer），明细进 outcome", async () => {
    const fixture = await makeFixture({ "note.txt": "hello eval" });
    const scenario = scenarioOf("fail-assertion", [
      { type: "assertion", assert: [{ type: "fileContains", path: "note.txt", contains: "不存在的内容" }] },
    ]);
    const { verdict } = await runScenario(scenario, {
      fixturesRoot: fixture,
      modelDriver: new EvalMockDriver(textOnly("任务完成")),
    });
    expect(verdict.pass).toBe(false);
    expect(verdict.failReason).toBe("scorer");
    expect(verdict.scorerOutcomes[0].details[0]).toContain("未命中子串");
  });

  it("场景 C：两次相邻同参 bash_run（自动批准 e2e 生效）→ 轨迹重试违规 → fail", async () => {
    const fixture = await makeFixture({});
    const scenario = scenarioOf("fail-retry", [
      { type: "trajectory", maxConsecutiveSameArgsRetries: 1 },
    ]);
    const driver = new EvalMockDriver([
      [echoTool("c1"), echoTool("c2", 1)],
      [{ type: "text", text: "完成" }],
    ]);
    const { verdict } = await runScenario(scenario, {
      fixturesRoot: fixture,
      modelDriver: driver,
    });
    expect(verdict.pass).toBe(false);
    expect(verdict.trajectoryDetails.some((d) => d.includes("同参连续重试"))).toBe(true);
    // 自动批准 e2e：两次 bash_run 挂起均被 EvalAutoApproveHub 秒批（次数在 hub 内，经报告 echo）
    expect(verdict.stepCount).toBeGreaterThanOrEqual(2);
  });

  it("场景 D：预算跑飞（maxSteps=1，脚本持续发工具调用）→ truncated → fail", async () => {
    const fixture = await makeFixture({});
    const scenario: Scenario = {
      ...scenarioOf("fail-budget", [{ type: "trajectory", maxToolErrorRate: 1 }]),
      budget: { maxSteps: 1, turnTimeoutMs: 30_000, maxRunTokens: 20_000 },
    };
    const { verdict } = await runScenario(scenario, {
      fixturesRoot: fixture,
      modelDriver: new EvalMockDriver([[echoTool("c1")], [echoTool("c2")], [echoTool("c3")]]),
    });
    expect(verdict.pass).toBe(false);
    expect(verdict.failReason).toBe("truncated");
    expect(verdict.finishReason).toBe("truncated");
  });

  it("评审 R-B：工作副本与 pristine 隔离——agent 改动不污染入库源", async () => {
    const pristine = await makeFixture({ "note.txt": "hello eval" });
    const work = await prepareWorkspaceFromPristine(pristine);
    // 副本含 pristine 全部文件
    expect(await fs.readFile(path.join(work, "note.txt"), "utf-8")).toBe("hello eval");
    // 副本内改动不回写 pristine
    await fs.writeFile(path.join(work, "dirty.txt"), "agent 产物", "utf-8");
    await expect(fs.readFile(path.join(pristine, "dirty.txt"), "utf-8")).rejects.toThrow();
    expect(await fs.readFile(path.join(pristine, "note.txt"), "utf-8")).toBe("hello eval");
  });

  it("报告：summarize + formatSummary + writeReports 落盘", async () => {
    const fixture = await makeFixture({ "note.txt": "hello eval" });
    const scenario = scenarioOf("report-case", [
      { type: "assertion", assert: [{ type: "fileExists", path: "note.txt" }] },
    ]);
    const runsRoot = await fs.mkdtemp(path.join(os.tmpdir(), "vuagent-eval-runs-"));
    cleanups.push(runsRoot);
    const startedAt = new Date();
    const { verdict } = await runScenario(scenario, {
      fixturesRoot: fixture,
      modelDriver: new EvalMockDriver(textOnly("完成")),
    });
    const verdicts = [verdict];
    const summary = summarize("core", verdicts, startedAt);
    expect(summary.total).toBe(1);
    expect(summary.passed).toBe(1);
    const text = formatSummary(summary, verdicts);
    expect(text).toContain("report-case");
    const { jsonlPath, summaryPath } = await writeReports(runsRoot, summary, verdicts);
    expect(await fs.readFile(jsonlPath, "utf-8")).toContain('"pass":true');
    expect(JSON.parse(await fs.readFile(summaryPath, "utf-8"))).toMatchObject({ suite: "core" });
  });
});
