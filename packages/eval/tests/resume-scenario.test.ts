import { describe, expect, it, afterEach } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { HarnessTool } from "@vuagent/server";
import { runScenario } from "../src/runner.js";
import { parseSuite } from "../src/schema.js";
import { EvalMockDriver, type EvalMockStep } from "../tests/helpers/eval-mock-driver.js";

/**
 * TASK-101 联动（v0.14，$0）：resume 场景 runner 编排——
 * priming 轮（工具步落 checkpoint）→ 显式续跑轮；内建断言 =
 * 续跑轮 turn_start 携带 resumed/resumedCheckpointId（缺失即 fail）。
 */
const cleanups: string[] = [];
afterEach(async () => {
  while (cleanups.length) {
    const dir = cleanups.pop()!;
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

/** $0 写文件工具（写进夹具副本工作区，评分可断言） */
function probeWriteTool(): HarnessTool {
  return {
    name: "probe_write",
    description: "写入文件（测试）",
    parameters: {
      type: "object",
      properties: { path: { type: "string" }, content: { type: "string" } },
      required: ["path", "content"],
    } as never,
    requiresApproval: false,
    execute: async (ctx: import("@vuagent/server").ToolExecutionContext) => {
      const root = ctx.workspace.rootPath;
      const target = path.join(root, String(ctx.args.path));
      await fs.writeFile(target, String(ctx.args.content), "utf-8");
      return { wrote: target };
    },
  } as unknown as HarnessTool;
}

const SUITE_YAML = `
id: resumesuite
model:
  profileRef: env
scenarios:
  - id: resume-case
    layer: e2e
    title: resume 编排
    prompt: "创建 progress.txt"
    budget: { maxSteps: 5, turnTimeoutMs: 30000, maxRunTokens: 20000 }
    approvals: auto
    resume:
      prompt: "继续补完"
      sideEffectFreeTools: [probe_write]
    scorers:
      - type: assertion
        assert:
          - { type: fileContains, path: progress.txt, contains: "step1 done" }
`;

describe("runner resume 场景编排（TASK-101 联动，$0）", () => {
  it("priming 轮落 checkpoint → 显式续跑 → 归因断言通过 + 评分对象为续跑轮产物", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "vuagent-eval-resume-"));
    cleanups.push(root);
    const fixtureDir = path.join(root, "fixtures", "resume-case");
    await fs.mkdir(fixtureDir, { recursive: true });

    const parsed = parseSuite(SUITE_YAML);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    // 三轮脚本：priming = 工具步（写文件，落 checkpoint）；续跑轮 = 文本收尾
    const steps: EvalMockStep[][] = [
      [
        {
          type: "tool_call",
          id: "call-priming-1",
          name: "probe_write",
          arguments: { path: "progress.txt", content: "step1 done" },
        },
      ],
      [{ type: "text", text: "priming 完成" }],
      [{ type: "text", text: "续跑完成（无需再动文件）" }],
    ];
    const driver = new EvalMockDriver(steps);

    const result = await runScenario(parsed.suite.scenarios[0], {
      fixturesRoot: root,
      modelDriver: driver,
      customTools: [probeWriteTool()],
    });

    expect(result.verdict.pass).toBe(true);
    // 断言对象是续跑轮产物：文件内容来自 priming 工具步，评分读取同一夹具副本
    expect(result.verdict.pass).toBe(true);
    // 内建归因断言事件在 events 里（turn_start.resumed）
    const turnStarts = result.events.filter(
      (e) => (e as { type?: string }).type === "turn_start"
    ) as Array<{ resumed?: boolean; resumedCheckpointId?: string }>;
    const resumedStart = turnStarts.find((e) => e.resumed === true);
    expect(resumedStart).toBeTruthy();
    expect(resumedStart?.resumedCheckpointId).toMatch(/^cp-/);
  });

  it("纯文本 priming → 续跑编排照常执行（自然收尾亦落 checkpoint），评分按断言判 fail", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "vuagent-eval-resume2-"));
    cleanups.push(root);
    const fixtureDir = path.join(root, "fixtures", "resume-case2");
    await fs.mkdir(fixtureDir, { recursive: true });

    const yaml = SUITE_YAML.replace("id: resume-case", "id: resume-case2");
    const parsed = parseSuite(yaml);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    // 纯文本 priming（自然收尾）→ checkpoint 仍可用 → 续跑照常执行；
    // pass=false 来自文件断言不满足（progress.txt 从未被写入），而非编排失败
    const driver = new EvalMockDriver([
      [{ type: "text", text: "priming（无工具步）" }],
      [{ type: "text", text: "续跑完成" }],
    ]);
    const result = await runScenario(parsed.suite.scenarios[0], {
      fixturesRoot: root,
      modelDriver: driver,
    });
    expect(result.verdict.pass).toBe(false);
    expect(result.verdict.failReason).toBe("scorer");
    const turnStarts = result.events.filter(
      (e) => (e as { type?: string }).type === "turn_start"
    ) as Array<{ resumed?: boolean }>;
    expect(turnStarts.find((e) => e.resumed === true)).toBeTruthy();
  });
});
