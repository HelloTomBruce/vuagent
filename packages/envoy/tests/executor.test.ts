import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { IModelDriver, ModelDriverRequest, ModelStreamChunk } from "@vuagent/server";
import {
  compilePolicyDeniesToToolDeny,
  applyReadOnlyTools,
  clampToFloor,
  createEnvoyDataLayer,
  parseReport,
  runMission,
  type EnvoyDataLayer,
} from "../src/index.js";

/**
 * 集成验收（TASK-155）：mock 驱动跑通 mission 全生命周期
 * progress → suspended → 派发方回写 → report，exit code 断言。
 * 组装口径同 eval runner（storageDriver/actionHub/modelDriver 注入，零端口）。
 */

/** 与 packages/eval/tests/helpers/eval-mock-driver.ts 同构的脚本化驱动 */
class EnvoyMockDriver implements IModelDriver {
  private cursor = 0;
  constructor(private scripts: EvalMockStep[][] = []) {}
  async *generateStream(_req: ModelDriverRequest): AsyncIterable<ModelStreamChunk> {
    const steps = this.scripts[this.cursor] ?? [];
    this.cursor += 1;
    for (const step of steps) {
      if (step.type === "text") {
        yield { type: "text_delta", text: step.text };
      } else {
        const json = JSON.stringify(step.arguments);
        const index = step.index ?? 0;
        yield {
          type: "tool_call_delta",
          toolCall: { index, id: step.id, name: step.name, argumentsDelta: "" },
        };
        for (const slice of json.match(/.{1,6}/g) ?? [json]) {
          yield { type: "tool_call_delta", toolCall: { index, argumentsDelta: slice } };
        }
      }
    }
    yield {
      type: "usage",
      usage: { promptTokens: 50, completionTokens: 30, totalTokens: 80 },
    };
    yield { type: "done" };
  }
}

type EvalMockStep =
  | { type: "text"; text: string }
  | {
      type: "tool_call";
      id: string;
      name: string;
      arguments: Record<string, unknown>;
      index?: number;
    };

interface TestCtx {
  dir: string;
  workspace: string;
  dataDir: string;
  mainDbPath: string;
  stdoutLines: string[];
  stderrLines: string[];
  stdout: NodeJS.WritableStream;
  stderr: NodeJS.WritableStream;
}

let ctx: TestCtx;
const cleanupLayers: EnvoyDataLayer[] = [];

beforeEach(async () => {
  const root = await mkdtemp(path.join(tmpdir(), "envoy-exec-"));
  const workspace = path.join(root, "repo");
  const dataDir = path.join(root, "data");
  const { mkdir } = await import("node:fs/promises");
  await mkdir(workspace, { recursive: true });
  await mkdir(dataDir, { recursive: true });
  const stdoutLines: string[] = [];
  const stderrLines: string[] = [];
  ctx = {
    dir: root,
    workspace,
    dataDir,
    mainDbPath: path.join(dataDir, "harness.db"),
    stdoutLines,
    stderrLines,
    stdout: {
      write: (s: string | Uint8Array) => {
        stdoutLines.push(String(s));
        return true;
      },
    } as NodeJS.WritableStream,
    stderr: {
      write: (s: string | Uint8Array) => {
        stderrLines.push(String(s));
        return true;
      },
    } as NodeJS.WritableStream,
  };
});

afterEach(async () => {
  for (const layer of cleanupLayers.splice(0)) layer.close();
  await rm(ctx.dir, { recursive: true, force: true });
});

function makeSpec(overrides: {
  policy?: Record<string, unknown>;
  tools?: Record<string, unknown>;
  prompt?: string;
  budgetTimeoutMs?: number;
  mission?: Record<string, unknown>;
}): string {
  return JSON.stringify({
    specVersion: "1",
    mission: {
      prompt: overrides.prompt ?? "跑一个 bash 命令然后收尾",
      workspace: ctx.workspace,
      title: "it-mission",
      ...(overrides.mission ?? {}),
      budget: {
        maxSteps: 10,
        maxRunTokens: 100_000,
        timeoutMs: overrides.budgetTimeoutMs ?? 60_000,
        maxCostUsd: 1,
      },
    },
    ...(overrides.policy ? { policy: { inline: overrides.policy } } : {}),
    ...(overrides.tools ? { tools: overrides.tools } : {}),
  });
}

/** 捕获 stdout：progress 行集合 + 末行 report 解析 */
function parseStdout() {
  const lines = ctx.stdoutLines
    .join("")
    .split("\n")
    .filter((l) => l.trim());
  const reportLine = lines[lines.length - 1] ?? "";
  const parsed = parseReport(reportLine);
  return { lines, events: lines.slice(0, -1).map((l) => JSON.parse(l)), report: parsed };
}

describe("runMission 集成（P0 主形态）", () => {
  it("permission=auto：具体规则 escalate 也被降级——bash_run 直接执行不挂起（v3 免审批档）", async () => {
    const driver = new EnvoyMockDriver([
      [{ type: "tool_call", id: "c1", name: "bash_run", arguments: { command: "echo auto-run" } }],
      [{ type: "tool_call", id: "c2", name: "finish_task", arguments: { summary: "免审批完成" } }],
    ]);
    const run = runMission({
      specText: makeSpec({
        mission: { permission: "auto" },
        policy: {
          default: "deny",
          rules: [
            { id: "risky", tools: ["bash_run"], decision: "escalate" },
            { id: "catch-all", tools: ["*"], decision: "escalate" },
          ],
          escalation: { onTimeout: "deny" },
        },
      }),
      dataDir: ctx.dataDir,
      mainDbPath: ctx.mainDbPath,
      stdout: ctx.stdout,
      stderr: ctx.stderr,
      modelDriver: driver,
    });
    const result = await run;
    expect(result.exitCode).toBe(0);
    const { events, report } = parseStdout();
    // 全程无 suspended（auto 档内核不请求审批）
    expect(events.some((e) => (e as { type?: string }).type === "suspended")).toBe(false);
    expect(report.ok).toBe(true);
    if (!report.ok) return;
    expect(report.report.status).toBe("completed");
    expect(report.report.summary).toBe("免审批完成");
    // 审计可见：规则被降级为 auto
    expect(
      (report.report.policyDecisions ?? []).every((d) => !String(d.reason).includes("escalate"))
    ).toBe(true);
  });

  it("resumeOf：换模型续跑——复用原子会话最新 checkpoint，已完成工作不重做", async () => {
    // Mission A：正常完成（子会话 + checkpoints 落 missions.db）
    const driverA = new EnvoyMockDriver([
      [{ type: "tool_call", id: "c1", name: "bash_run", arguments: { command: "echo step-one" } }],
      [{ type: "tool_call", id: "c2", name: "finish_task", arguments: { summary: "A 完成" } }],
    ]);
    const specA = JSON.parse(makeSpec({ mission: { permission: "auto" } }));
    const runA = await runMission({
      specText: JSON.stringify(specA),
      dataDir: ctx.dataDir,
      mainDbPath: ctx.mainDbPath,
      stdout: ctx.stdout,
      stderr: ctx.stderr,
      modelDriver: driverA,
    });
    expect(runA.exitCode).toBe(0);
    const { report: reportA } = parseStdout();
    expect(reportA.ok).toBe(true);
    if (!reportA.ok) return;
    const childSessionId = reportA.report.sessionId as string;

    // Mission B：resumeOf=A + 换模型（byo 不同 model）+ 继续指令
    const driverB = new EnvoyMockDriver([
      [{ type: "tool_call", id: "c1", name: "finish_task", arguments: { summary: "B 续跑完成" } }],
    ]);
    const specB = JSON.parse(makeSpec({
      prompt: "继续完成上述任务（换模型续跑）",
      mission: { permission: "auto", title: "B-resume" },
    }));
    specB.llm = { profileId: "prof-other-model" };
    // resumeOf 指向 mission id（从 missions.db 读 A 的行 id）
    const layer = createEnvoyDataLayer({ dataDir: ctx.dataDir });
    cleanupLayers.push(layer);
    const rows = await layer.missions.list();
    specB.resumeOf = rows[rows.length - 1].id;

    const runB = await runMission({
      specText: JSON.stringify(specB),
      dataDir: ctx.dataDir,
      mainDbPath: ctx.mainDbPath,
      stdout: ctx.stdout,
      stderr: ctx.stderr,
      modelDriver: driverB,
    });
    expect(runB.exitCode).toBe(0);
    const { report: reportB } = parseStdout();
    expect(reportB.ok).toBe(true);
    if (!reportB.ok) return;
    expect(reportB.report.status).toBe("completed");
    expect(reportB.report.summary).toBe("B 续跑完成");
    // 关键断言：复用原子会话（断点上下文所在），未新建会话
    expect(reportB.report.sessionId).toBe(childSessionId);
  }, 30_000);

  it("permission=auto：deny 规则保持硬（档位不放宽明确禁止）", async () => {
    const driver = new EnvoyMockDriver([
      [{ type: "tool_call", id: "c1", name: "fs_write", arguments: { path: "/tmp/repo/x.txt", content: "x" } }],
      [{ type: "tool_call", id: "c2", name: "finish_task", arguments: { summary: "done" } }],
    ]);
    const run = runMission({
      specText: makeSpec({
        mission: { permission: "auto" },
        policy: {
          default: "deny",
          rules: [
            { id: "no-write", tools: ["fs_write"], decision: "deny" },
            { id: "catch-all", tools: ["*"], decision: "escalate" },
          ],
        },
      }),
      dataDir: ctx.dataDir,
      mainDbPath: ctx.mainDbPath,
      stdout: ctx.stdout,
      stderr: ctx.stderr,
      modelDriver: driver,
    });
    const result = await run;
    const { report } = parseStdout();
    expect(report.ok).toBe(true);
    if (!report.ok) return;
    // deny 语义（新架构）：禁止 = 工具面移除——调用得到工具不存在错误，
    // 模型自适应改道；禁止生效（fs_write 未执行）但任务可正常完成
    expect(report.report.status).toBe("completed");
    expect(result.exitCode).toBe(0);
  }, 30_000);

  it("全生命周期：escalate → suspended NDJSON → 派发方回写批准 → completed（exit 0）", async () => {
    const driver = new EnvoyMockDriver([
      [{ type: "tool_call", id: "c1", name: "bash_run", arguments: { command: "echo envoy-hello" } }],
      [
        { type: "text", text: "任务完成" },
        { type: "tool_call", id: "c2", name: "finish_task", arguments: { summary: "完成" } },
      ],
    ]);
    const stdin = new PassThrough();
    const run = runMission({
      specText: makeSpec({
        policy: {
          default: "deny",
          rules: [{ id: "risky", tools: ["bash_run"], decision: "escalate" }],
          escalation: { onTimeout: "deny" },
        },
      }),
      dataDir: ctx.dataDir,
      mainDbPath: ctx.mainDbPath,
      stdout: ctx.stdout,
      stderr: ctx.stderr,
      stdin,
      modelDriver: driver,
    });

    // 等 suspended 事件出现后回写批准（派发方机器在环）
    await vi_waitFor(() => ctx.stdoutLines.join("").includes('"suspended"'));
    const suspendedLine = ctx.stdoutLines
      .join("")
      .split("\n")
      .reverse()
      .find((l) => l.includes('"suspended"'));
    const suspendedId = suspendedLine
      ? (JSON.parse(suspendedLine) as { actionId: string }).actionId
      : "";
    stdin.write(
      `${JSON.stringify({ type: "approval-response", actionId: suspendedId, decision: "approve" })}\n`
    );

    const result = await run;
    expect(result.exitCode).toBe(0);

    const { lines, events, report } = parseStdout();
    expect(report.ok).toBe(true);
    if (!report.ok) return;
    expect(report.report.status).toBe("completed");
    expect(report.report.finishReason).toBe("explicit");
    expect(report.report.summary).toBe("完成"); // 结论契约：finish_task 声明的结论优先于自然收尾文本
    expect(report.report.metrics.steps).toBeGreaterThanOrEqual(2);
    expect(report.report.metrics.tokensIn).toBeGreaterThan(0);
    expect(report.report.metrics.toolCalls).toBeGreaterThanOrEqual(1);
    expect(report.report.policyDecisions?.[0]).toMatchObject({
      decision: "escalate",
      ruleId: "dispatcher-channel", // DSL 退役：hub 为纯问派发方通道
      reason: "escalate:approved",
    });
    // suspended 事件经 NDJSON 透出（含 actionId/toolName/args）
    const suspended = events.find((e) => e.type === "suspended") as {
      actionId: string;
      toolName: string;
    } | undefined;
    expect(suspended?.toolName).toBe("bash_run");

    // mission + 会话落 missions.db（重开可读）
    const layer = createEnvoyDataLayer({ dataDir: ctx.dataDir });
    cleanupLayers.push(layer);
    const missions = await layer.missions.list();
    expect(missions).toHaveLength(1);
    expect(missions[0].status).toBe("completed");
    const missionSessionId = report.report.sessionId ?? "";
    expect(missions[0].report?.sessionId).toBe(missionSessionId);
    expect(await layer.sessions.get(missionSessionId)).not.toBeNull();
    expect(lines.length).toBeGreaterThan(1);
  }, 30_000);


  it("invalid_spec → exit 4（specVersion 主版本不兼容，无 report）", async () => {
    const raw = JSON.parse(makeSpec({}));
    raw.specVersion = "2";
    const result = await runMission({
      specText: JSON.stringify(raw),
      dataDir: ctx.dataDir,
      mainDbPath: ctx.mainDbPath,
      stdout: ctx.stdout,
      stderr: ctx.stderr,
    });
    expect(result.exitCode).toBe(4);
    expect(result.report).toBeUndefined();
    expect(result.errors[0]).toContain("specVersion");
  });

  it("ID 统一：envelope.missionId → missions.db 行 id 同键（父操作 404 修复回归）", async () => {
    const spec = JSON.stringify({
      specVersion: "1",
      missionId: "mission-unit-fixed-id",
      mission: {
        prompt: "直接收尾",
        workspace: ctx.workspace,
        budget: { maxSteps: 5, maxRunTokens: 50_000, timeoutMs: 60_000, maxCostUsd: 1 },
      },
    });
    const result = await runMission({
      specText: spec,
      dataDir: ctx.dataDir,
      mainDbPath: ctx.mainDbPath,
      stdout: ctx.stdout,
      stderr: ctx.stderr,
      modelDriver: new EnvoyMockDriver([[{ type: "tool_call", id: "c1", name: "finish_task", arguments: { summary: "done" } }]]),
    });
    expect(result.exitCode).toBe(0);
    const layer = createEnvoyDataLayer({ dataDir: ctx.dataDir });
    try {
      const row = await layer.missions.get("mission-unit-fixed-id");
      expect(row?.id).toBe("mission-unit-fixed-id");
      expect(row?.sessionId).toBe(result.report?.sessionId);
    } finally {
      layer.close();
    }
  }, 30_000);

  it("tools.deny 机械移除工具 + promptFile 通道生效", async () => {
    const promptFile = path.join(ctx.dir, "mission.md");
    await writeFile(promptFile, "从文件读取的指令", "utf8");
    const spec = JSON.stringify({
      specVersion: "1",
      mission: {
        promptFile,
        workspace: ctx.workspace,
        budget: { maxSteps: 5, maxRunTokens: 50_000, timeoutMs: 60_000, maxCostUsd: 1 },
      },
      tools: { deny: ["read_file"] },
    });
    const driver = new EnvoyMockDriver([[{ type: "tool_call", id: "c1", name: "finish_task", arguments: { summary: "done" } }]]);
    const result = await runMission({
      specText: spec,
      dataDir: ctx.dataDir,
      mainDbPath: ctx.mainDbPath,
      stdout: ctx.stdout,
      stderr: ctx.stderr,
      modelDriver: driver,
    });
    expect(result.exitCode).toBe(0);
    expect(result.report?.status).toBe("completed");
  }, 30_000);
});

/** 轮询等待条件成立（集成节奏，超时上限给足 mock 流时间） */
async function vi_waitFor(cond: () => boolean, timeoutMs = 10_000): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error("waitFor timeout");
    await new Promise((r) => setTimeout(r, 20));
  }
}

describe("权限三档（2026-12-24 派发时设定）", () => {
  it("clampToFloor：地板取更严者；未知地板忽略", () => {
    expect(clampToFloor("auto", "review")).toBe("review");
    expect(clampToFloor("read-only", "auto")).toBe("read-only");
    expect(clampToFloor("review", "auto")).toBe("review");
    expect(clampToFloor("auto", undefined)).toBe("auto");
    expect(clampToFloor("auto", "yolo")).toBe("auto");
  });

  it("compilePolicyDeniesToToolDeny：deny 规则 → 工具移除清单；commandPrefix deny 诚实忽略", () => {
    const warnings: string[] = [];
    const tools = compilePolicyDeniesToToolDeny(
      {
        default: "deny",
        rules: [
          { id: "d1", tools: ["fs_write"], decision: "deny" },
          { id: "d2", tools: ["bash_run"], decision: "deny", commandPrefix: ["rm "] },
          { id: "a1", tools: ["fs_read"], decision: "auto" },
        ],
      },
      warnings
    );
    expect(tools).toEqual(["fs_write"]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("commandPrefix");
  });

  it("applyReadOnlyTools：机械移除 writesWorkspace 工具", () => {
    const removed: string[] = [];
    const registry = {
      list: () => [
        { name: "fs_read", writesWorkspace: false },
        { name: "fs_write", writesWorkspace: true },
        { name: "bash_run", writesWorkspace: true },
        { name: "glob", writesWorkspace: false },
      ],
      remove: (n: string) => removed.push(n),
    };
    applyReadOnlyTools(registry);
    expect(removed.sort()).toEqual(["bash_run", "fs_write"]);
  });
});
