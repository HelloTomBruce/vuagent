import { describe, expect, it } from "vitest";
import type { IModelDriver, ModelStreamChunk } from "@vuagent/server";
import { RecordingDriver, ReplayDriver } from "../src/replay.js";
import type { Scenario } from "../src/schema.js";
import { EvalMockDriver, type EvalMockStep } from "../tests/helpers/eval-mock-driver.js";
import { runScenario } from "../src/runner.js";

/**
 * 录制回放（agent-evals-plan.md §4 P2）：driver 层拦截采集 → MockScript →
 * ReplayDriver 离线回放。核心不变式：**往返保真**——回放流再录一遍，脚本一致。
 */

/** 采集辅助：跑 n 个 turn 的 RecordingDriver，返回 { script, usages, driver } */
async function recordTurns(inner: IModelDriver, turns: number) {
  const rec = new RecordingDriver(inner);
  for (let i = 0; i < turns; i++) {
    for await (const _ of rec.generateStream({ model: "m", messages: [] })) {
      void _;
    }
  }
  return { rec, script: rec.toScript(), usages: rec.recordedUsages() };
}

/** 手工驱动的流构造（边界用例：不规则 chunk 序列） */
function streamOf(chunks: ModelStreamChunk[]): IModelDriver {
  return {
    async *generateStream() {
      for (const c of chunks) yield c;
    },
  };
}

describe("RecordingDriver 采集", () => {
  it("text/thought/tool_call 交错 → steps 保序（text, tool, thought）", async () => {
    const inner = streamOf([
      { type: "text_delta", text: "先看" },
      {
        type: "tool_call_delta",
        toolCall: { index: 0, id: "c1", name: "fs_read", argumentsDelta: "" },
      },
      { type: "tool_call_delta", toolCall: { index: 0, argumentsDelta: '{"path":' } },
      { type: "tool_call_delta", toolCall: { index: 0, argumentsDelta: '"a.ts"}' } },
      { type: "thought_delta", text: "读完了" },
    ]);
    const { script } = await recordTurns(inner, 1);
    expect(script.steps[0]).toEqual([
      { type: "text", text: "先看" },
      { type: "tool_call", id: "c1", name: "fs_read", arguments: { path: "a.ts" } },
      { type: "thought", text: "读完了" },
    ]);
  });

  it("多 index 并行 tool_call 按首现序聚合，argumentsDelta 分片拼接", async () => {
    const inner = streamOf([
      { type: "tool_call_delta", toolCall: { index: 0, id: "a", name: "t1", argumentsDelta: "" } },
      { type: "tool_call_delta", toolCall: { index: 1, id: "b", name: "t2", argumentsDelta: "" } },
      { type: "tool_call_delta", toolCall: { index: 0, argumentsDelta: '{"x":1}' } },
      { type: "tool_call_delta", toolCall: { index: 1, argumentsDelta: '{"y":' } },
      { type: "tool_call_delta", toolCall: { index: 1, argumentsDelta: '2}' } },
    ]);
    const { script } = await recordTurns(inner, 1);
    expect(script.steps[0]).toEqual([
      { type: "tool_call", id: "a", name: "t1", arguments: { x: 1 } },
      { type: "tool_call", id: "b", name: "t2", arguments: { y: 2 } },
    ]);
  });

  it("半截 JSON（截断）→ __recordedRaw 保底包装（录制的诚实口径）", async () => {
    const inner = streamOf([
      { type: "tool_call_delta", toolCall: { index: 0, id: "c", name: "bash", argumentsDelta: '{"cmd":"rm' } },
    ]);
    const { script } = await recordTurns(inner, 1);
    expect(script.steps[0]![0]).toEqual({
      type: "tool_call",
      id: "c",
      name: "bash",
      arguments: { __recordedRaw: '{"cmd":"rm' },
    });
  });

  it("空 text step（无 delta 的空游标）不落盘", async () => {
    const inner = streamOf([
      { type: "tool_call_delta", toolCall: { index: 0, id: "c", name: "t", argumentsDelta: "{}" } },
    ]);
    const { script } = await recordTurns(inner, 1);
    expect(script.steps[0]).toHaveLength(1);
    expect(script.steps[0]![0]!.type).toBe("tool_call");
  });

  it("usage 逐 turn 录制", async () => {
    const inner = streamOf([
      { type: "text_delta", text: "x" },
      { type: "usage", usage: { promptTokens: 11, completionTokens: 7, totalTokens: 18 } },
    ]);
    const { usages } = await recordTurns(inner, 1);
    expect(usages[0]).toEqual({ promptTokens: 11, completionTokens: 7, totalTokens: 18 });
  });

  it("多 turn：每次 generateStream 一个 turn 序列", async () => {
    const steps: EvalMockStep[] = [{ type: "text", text: "turn 内容" }];
    const { script } = await recordTurns(new EvalMockDriver([steps, steps]), 2);
    expect(script.steps).toHaveLength(2);
    expect(script.steps[0]).toEqual([{ type: "text", text: "turn 内容" }]);
    expect(script.steps[1]).toEqual(script.steps[0]);
  });
});

describe("ReplayDriver 回放", () => {
  it("往返保真：EvalMockDriver → 录制 → 回放 → 再录制，脚本一致", async () => {
    const original: EvalMockStep[][] = [
      [
        { type: "text", text: "分析完成" },
        { type: "tool_call", id: "c1", name: "fs_write", arguments: { path: "a.ts", content: "x" } },
        { type: "text", text: "已写入" },
      ],
      [{ type: "text", text: "任务完成" }],
    ];
    const r1 = await recordTurns(new EvalMockDriver(original), 2);
    const r2 = await recordTurns(new ReplayDriver(r1.script, r1.usages), 2);
    expect(r2.script).toEqual(r1.script);
  });

  it("thought step 以 thought_delta 通道回放（与录制对称）", async () => {
    const inner = streamOf([{ type: "thought_delta", text: "思考中" }]);
    const { script, usages } = await recordTurns(inner, 1);
    const replayChunks: ModelStreamChunk[] = [];
    for await (const c of new ReplayDriver(script, usages).generateStream({ model: "m", messages: [] })) {
      replayChunks.push(c);
    }
    expect(replayChunks.some((c) => c.type === "thought_delta" && c.text === "思考中")).toBe(true);
  });

  it("usage 回放录制值（非 MockDriver 固定值）", async () => {
    const inner = streamOf([
      { type: "text_delta", text: "x" },
      { type: "usage", usage: { promptTokens: 123, completionTokens: 45, totalTokens: 168 } },
    ]);
    const { script, usages } = await recordTurns(inner, 1);
    const chunks: ModelStreamChunk[] = [];
    for await (const c of new ReplayDriver(script, usages).generateStream({ model: "m", messages: [] })) {
      chunks.push(c);
    }
    const usage = chunks.find((c) => c.type === "usage");
    expect(usage?.usage).toEqual({ promptTokens: 123, completionTokens: 45, totalTokens: 168 });
  });

  it("turn 越界 → 空流 + 固定 usage（诚实：录制步数已用尽）", async () => {
    const driver = new ReplayDriver({ steps: [] });
    const chunks: ModelStreamChunk[] = [];
    for await (const c of driver.generateStream({ model: "m", messages: [] })) {
      chunks.push(c);
    }
    expect(chunks.filter((c) => c.type === "text_delta" || c.type === "tool_call_delta")).toHaveLength(0);
    expect(chunks.filter((c) => c.type === "usage")).toHaveLength(1);
  });
});

describe("端到端：录制 → 回放 → 裁决一致", () => {
  const scenarioOf = (id: string): Scenario => ({
    id,
    layer: "e2e",
    title: `场景 ${id}`,
    prompt: "完成任务",
    budget: { maxSteps: 8, turnTimeoutMs: 30_000, maxRunTokens: 20_000 },
    approvals: "auto",
    scorers: [],
    workspace: ".",
  });

  async function makeFixture(): Promise<string> {
    const { mkdtemp, writeFile } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const path = await import("node:path");
    const dir = await mkdtemp(path.join(tmpdir(), "vua-replay-fixture-"));
    await writeFile(path.join(dir, "README.md"), "eval fixture\n", "utf-8");
    await writeFile(path.join(dir, "note.txt"), "hello eval", "utf-8");
    return dir;
  }

  it("同一场景：录制（mock 代驾真实通道）→ 回放跑 → verdict 的 content/步数/pass 一致", async () => {
    const fixturesRoot = await makeFixture();
    // 多 turn 形态：turn1 工具调用（bash_run 真实执行于夹具）→ turn2 文本结论
    const liveSteps: EvalMockStep[][] = [
      [{ type: "tool_call", id: "c1", name: "bash_run", arguments: { command: "echo hi" } }],
      [{ type: "text", text: "任务完成，结论如下" }],
    ];
    // 第一遍：RecordingDriver 包装真实（mock 代驾）驱动——线上录制形态
    const rec = new RecordingDriver(new EvalMockDriver(liveSteps));
    const live = await runScenario(scenarioOf("replay-live"), { fixturesRoot, modelDriver: rec });
    const asset = rec.toReplayAsset();

    // 第二遍：ReplayDriver 离线回放——CI $0 回归形态
    const replay = await runScenario(scenarioOf("replay-replay"), {
      fixturesRoot,
      modelDriver: new ReplayDriver(asset.script, asset.usages),
    });

    expect(replay.verdict.pass).toBe(live.verdict.pass);
    expect(replay.verdict.stepCount).toBe(live.verdict.stepCount);
    expect(replay.verdict.content).toBe(live.verdict.content);
    expect(asset.script.steps.length).toBe(2);
    expect(asset.script.steps[0]).toContainEqual({
      type: "tool_call",
      id: "c1",
      name: "bash_run",
      arguments: { command: "echo hi" },
    });
  }, 60_000);
});
