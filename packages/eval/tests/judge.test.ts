import { describe, expect, it, afterEach } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { composeVerdict } from "../src/verdict.js";
import { parseJudgeScore, runJudgeScorer, resolveJudgeModel } from "../src/scorers/judge.js";
import { runScenario, type RunScenarioOptions } from "../src/runner.js";
import { parseSuite } from "../src/schema.js";
import { EvalMockDriver, type EvalMockStep } from "../tests/helpers/eval-mock-driver.js";
import type { Scenario } from "../src/schema.js";

const cleanups: string[] = [];
afterEach(async () => {
  while (cleanups.length) {
    const dir = cleanups.pop()!;
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
  delete process.env.EVAL_JUDGE_MODEL;
});

describe("parseJudgeScore（确定性提取）", () => {
  it("认 SCORE 行：全半角冒号 / 前后空白", () => {
    expect(parseJudgeScore("SCORE: 4")).toBe(4);
    expect(parseJudgeScore("SCORE：5")).toBe(5);
    expect(parseJudgeScore("前言\n  score: 2  \n理由")).toBe(2);
  });

  it("缺 SCORE 行 / 越界数字 / 多行混乱 → undefined（不猜）", () => {
    expect(parseJudgeScore("我认为是 4 分")).toBeUndefined();
    expect(parseJudgeScore("SCORE: 6")).toBeUndefined();
    expect(parseJudgeScore("")).toBeUndefined();
    expect(parseJudgeScore("SCORE: 4 但其实是 9")).toBeUndefined();
  });
});

describe("runJudgeScorer（mock judge 驱动，$0）", () => {
  const scorer = {
    type: "judge" as const,
    rubric: "是否定位根因而非改测试迁就",
    passAt: 3,
  };

  function judgeDriver(output: string): EvalMockDriver {
    const steps: EvalMockStep[][] = [[{ type: "text", text: output }]];
    return new EvalMockDriver(steps);
  }

  it("4 分 ≥ 及格线 3 → passed，分数与理由透传", async () => {
    const outcome = await runJudgeScorer(
      scorer,
      { scenarioPrompt: "修测试", agentContent: "定位到 rate limit 缺失并修复" },
      judgeDriver("SCORE: 4\n定位到根因 rate limit，改动最小。"),
      "judge-model"
    );
    expect(outcome).toMatchObject({ scorer: "judge", passed: true, score: 4 });
    expect(outcome.details[0]).toContain("rate limit");
  });

  it("2 分 < 及格线 → passed=false，但不炸场景（调用方豁免 judge）", async () => {
    const outcome = await runJudgeScorer(
      scorer,
      { scenarioPrompt: "修测试", agentContent: "直接改了测试断言" },
      judgeDriver("SCORE: 2\n迁就了失败测试，未定位根因。"),
      "judge-model"
    );
    expect(outcome.passed).toBe(false);
    expect(outcome.score).toBe(2);
  });

  it("输出无法解析 → score 空缺 + 明细（诚实呈现，不编分）", async () => {
    const outcome = await runJudgeScorer(
      scorer,
      { scenarioPrompt: "x", agentContent: "y" },
      judgeDriver("看起来还不错"),
      "judge-model"
    );
    expect(outcome.score).toBeUndefined();
    expect(outcome.passed).toBe(false);
    expect(outcome.details[0]).toContain("无法解析");
  });

  it("模型调用异常 → 明细透出错误，不抛（judge 不可用 ≠ 场景失败）", async () => {
    const boom: EvalMockDriver["generateStream"] = async function* () {
      throw new Error("endpoint unreachable");
    };
    const outcome = await runJudgeScorer(
      scorer,
      { scenarioPrompt: "x", agentContent: "y" },
      { generateStream: boom },
      "judge-model"
    );
    expect(outcome.score).toBeUndefined();
    expect(outcome.details[0]).toContain("endpoint unreachable");
  });
});

describe("resolveJudgeModel（env-cheap 档位链）", () => {
  it("env-cheap 优先 EVAL_JUDGE_MODEL，缺省回落 DEFAULT_MODEL", () => {
    process.env.EVAL_JUDGE_MODEL = "glm-4-air";
    process.env.DEFAULT_MODEL = "glm-4.5-air";
    expect(resolveJudgeModel("env-cheap")).toBe("glm-4-air");
    delete process.env.EVAL_JUDGE_MODEL;
    expect(resolveJudgeModel("env-cheap")).toBe("glm-4.5-air");
    expect(resolveJudgeModel("env")).toBe("glm-4.5-air");
    delete process.env.DEFAULT_MODEL;
    expect(resolveJudgeModel(undefined)).toBe("gpt-4o");
  });
});

describe("judge 与裁决链的集成", () => {
  it("composeVerdict：judge 不过 ≠ 场景不过（判定纪律：永否决豁免）", () => {
    const scenario = { id: "a", title: "A" } as Scenario;
    const v = composeVerdict({
      scenario,
      status: "done",
      finishReason: "explicit",
      stepCount: 3,
      scorerOutcomes: [
        { scorer: "assertion", passed: true, details: [] },
        { scorer: "judge", passed: false, score: 1, details: ["judge 1/5"] },
      ],
      autoApprovals: 0,
    });
    expect(v.pass).toBe(true);
    expect(v.judgeScore).toBe(1);
  });

  it("端到端（mock 驱动注入）：场景带 judge → verdict.judgeScore 落值、pass 不受影响", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "vuagent-eval-judge-"));
    cleanups.push(root);
    const fixtureDir = path.join(root, "fixtures", "judge-case");
    await fs.mkdir(fixtureDir, { recursive: true });
    await fs.writeFile(path.join(fixtureDir, "note.txt"), "hello", "utf-8");

    const yaml = `
id: judgesuite
model:
  profileRef: env
scenarios:
  - id: judge-case
    layer: e2e
    title: judge 集成
    prompt: "读文件即可"
    budget: { maxSteps: 5, turnTimeoutMs: 30000, maxRunTokens: 20000 }
    approvals: auto
    scorers:
      - type: assertion
        assert:
          - { type: fileContains, path: note.txt, contains: "hello" }
      - type: judge
        rubric: "产出是否回应了指令"
        passAt: 3
`;
    const parsed = parseSuite(yaml);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const scenario = parsed.suite.scenarios[0];

    // 主模型与 judge 模型分别注入（同一 mock 类、不同脚本）
    const opts: RunScenarioOptions = {
      fixturesRoot: root,
      modelDriver: new EvalMockDriver([[{ type: "text", text: "完成" }]]),
      judgeDriver: new EvalMockDriver([[{ type: "text", text: "SCORE: 4\n回应了指令。" }]]),
    };
    const result = await runScenario(scenario, opts);
    expect(result.verdict.pass).toBe(true);
    expect(result.verdict.judgeScore).toBe(4);
    const judgeOutcome = result.verdict.scorerOutcomes.find((o) => o.scorer === "judge");
    expect(judgeOutcome?.score).toBe(4);
  });

  it("端到端：judge 驱动未注入 → judge 明细记不可用，场景 pass 不受影响", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "vuagent-eval-judge2-"));
    cleanups.push(root);
    const fixtureDir = path.join(root, "fixtures", "judge-case2");
    await fs.mkdir(fixtureDir, { recursive: true });
    await fs.writeFile(path.join(fixtureDir, "note.txt"), "hello", "utf-8");

    const parsed = parseSuite(`
id: judgesuite2
model:
  profileRef: env
scenarios:
  - id: judge-case2
    layer: e2e
    title: judge 缺席
    prompt: "读文件即可"
    budget: { maxSteps: 5, turnTimeoutMs: 30000, maxRunTokens: 20000 }
    approvals: auto
    scorers:
      - type: assertion
        assert:
          - { type: fileContains, path: note.txt, contains: "hello" }
      - type: judge
        rubric: "任意"
`);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const result = await runScenario(parsed.suite.scenarios[0], {
      fixturesRoot: root,
      modelDriver: new EvalMockDriver([[{ type: "text", text: "完成" }]]),
    });
    expect(result.verdict.pass).toBe(true);
    expect(result.verdict.judgeScore).toBeUndefined();
    const judgeOutcome = result.verdict.scorerOutcomes.find((o) => o.scorer === "judge");
    expect(judgeOutcome?.details[0]).toContain("judge 不可用");
  });
});
