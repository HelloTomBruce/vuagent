/**
 * 录制回放（agent-evals-plan.md §4 P2）：把真实模型 run 的每步决策
 * 采集为 MockScript JSON，此后该场景在 CI 离线免费回归——
 * 轴 B 花钱发现的真实回归，沉淀为轴 A $0 守护。
 *
 * 格式与 server tests/helpers/mock-driver.ts 的 MockScript 对齐（单轨的是
 * **格式**，不是实现——server 测试替身不动；本文件扩展 thought step，
 * server MockDriver 对未知 step 静默跳过，兼容）。
 *
 * 录制通道 = driver 层拦截（RecordingDriver 包装真实 driver）：轨迹台账
 * （TrajectoryEvent）只有 title/detail/result 文本粒度，不含模型原始决策，
 * 唯一正确粒度在 generateStream 流上。
 */
import type {
  IModelDriver,
  ModelDriverRequest,
  ModelStreamChunk,
} from "@vuagent/server";

/* ----------------------------- 脚本格式 ----------------------------- */

export type MockStep =
  | { type: "text"; text: string }
  | { type: "thought"; text: string }
  | {
      type: "tool_call";
      id: string;
      name: string;
      arguments: Record<string, unknown>;
    };

export interface MockScript {
  /** 每个 turn 对应一个 steps 序列（与 server tests MockScript 同形状） */
  steps: MockStep[][];
}

/** 脚本级 usage 录制（回放时回放真实 token 口径，替代 MockDriver 的固定值） */
export interface RecordedUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

/* ----------------------------- 录制端 ----------------------------- */

/** 单个 turn 的采集状态 */
interface TurnRecording {
  steps: MockStep[];
  /** 文本累积的当前 step 游标（-1 = 无在途 text step） */
  textCursor: number;
  thoughtCursor: number;
  /** tool_call 聚合：index → { id, name, argumentsJson }（argumentsDelta 分片拼接） */
  toolCalls: Map<number, { id: string; name: string; argumentsJson: string }>;
  /** index 出现顺序（输出 steps 按首现序，与模型产出序一致） */
  toolCallOrder: number[];
  usage?: RecordedUsage;
}

/** 关闭在途 tool_call 聚合 → 定型 step */
function flushToolCalls(rec: TurnRecording): void {
  for (const index of rec.toolCallOrder) {
    const tc = rec.toolCalls.get(index)!;
    let argumentsRecord: Record<string, unknown> = {};
    try {
      argumentsRecord = JSON.parse(tc.argumentsJson || "{}") as Record<string, unknown>;
    } catch {
      // 半截 JSON（截断/预算杀）：arguments 保底为解析失败的原文包装，
      // 回放时模型会看到同样的坏参数——录制的诚实口径
      argumentsRecord = { __recordedRaw: tc.argumentsJson };
    }
    rec.steps.push({ type: "tool_call", id: tc.id, name: tc.name, arguments: argumentsRecord });
  }
  rec.toolCalls.clear();
  rec.toolCallOrder = [];
}

/** 关闭在途 text/thought 累积 */
function flushText(rec: TurnRecording): void {
  // 在途 step 已在数组内原地累加（recordChunk 直接 += steps[cursor].text）——
  // flush 只负责关闭游标；空 step（无任何 delta）删除不落盘
  if (rec.textCursor >= 0) {
    const step = rec.steps[rec.textCursor] as { type: "text"; text: string };
    if (!step.text) rec.steps.splice(rec.textCursor, 1);
    rec.textCursor = -1;
  }
  if (rec.thoughtCursor >= 0) {
    const step = rec.steps[rec.thoughtCursor] as { type: "thought"; text: string };
    if (!step.text) rec.steps.splice(rec.thoughtCursor, 1);
    rec.thoughtCursor = -1;
  }
}

/**
 * 录制驱动（包装真实 driver）：generateStream 对 agent-loop **逐字节透明**——
 * 每个 chunk 原样透传的同时采集进当前 turn 的 steps。
 * 每次 generateStream 调用 = 一个 turn（与 agent-loop 的驱动调用节奏一致）。
 */
export class RecordingDriver implements IModelDriver {
  private readonly turns: MockStep[][] = [];

  constructor(private readonly inner: IModelDriver) {}

  async *generateStream(req: ModelDriverRequest): AsyncIterable<ModelStreamChunk> {
    const rec: TurnRecording = {
      steps: [],
      textCursor: -1,
      thoughtCursor: -1,
      toolCalls: new Map(),
      toolCallOrder: [],
    };

    for await (const chunk of this.inner.generateStream(req)) {
      this.recordChunk(rec, chunk);
      yield chunk;
    }

    // 流结束：关闭在途聚合（工具调用 JSON 总是流内完成；text/thought 可能以
    // 非零累积收尾——flush 定型）
    flushText(rec);
    flushToolCalls(rec);
    this.turns.push(rec.steps);
    this.usages.push(rec.usage);
  }

  private recordChunk(rec: TurnRecording, chunk: ModelStreamChunk): void {
    switch (chunk.type) {
      case "text_delta": {
        flushToolCalls(rec);
        if (rec.thoughtCursor >= 0) {
          // thought→text 切换：先定型 thought
          flushText(rec);
        }
        if (rec.textCursor < 0) {
          rec.steps.push({ type: "text", text: "" });
          rec.textCursor = rec.steps.length - 1;
        }
        (rec.steps[rec.textCursor] as { type: "text"; text: string }).text += chunk.text ?? "";
        break;
      }
      case "thought_delta": {
        flushToolCalls(rec);
        if (rec.textCursor >= 0) {
          flushText(rec);
        }
        if (rec.thoughtCursor < 0) {
          rec.steps.push({ type: "thought", text: "" });
          rec.thoughtCursor = rec.steps.length - 1;
        }
        (rec.steps[rec.thoughtCursor] as { type: "thought"; text: string }).text += chunk.text ?? "";
        break;
      }
      case "tool_call_delta": {
        const tc = chunk.toolCall;
        if (!tc) break;
        // text/thought 与 tool_call 交错：先定型文本
        flushText(rec);
        let entry = rec.toolCalls.get(tc.index);
        if (!entry) {
          entry = { id: tc.id ?? `call_${tc.index}`, name: tc.name ?? "", argumentsJson: "" };
          rec.toolCalls.set(tc.index, entry);
          rec.toolCallOrder.push(tc.index);
        }
        if (tc.id) entry.id = tc.id;
        if (tc.name) entry.name = tc.name;
        entry.argumentsJson += tc.argumentsDelta ?? "";
        break;
      }
      case "usage": {
        rec.usage = {
          promptTokens: chunk.usage?.promptTokens ?? 0,
          completionTokens: chunk.usage?.completionTokens ?? 0,
          totalTokens: chunk.usage?.totalTokens ?? 0,
        };
        break;
      }
      case "done":
        break;
    }
  }

  /** run 结束调用：产出可回放脚本（写入 evals/replays/<scenario>.json） */
  toScript(): MockScript {
    return { steps: this.turns.map((steps) => steps.map((s) => ({ ...s }))) };
  }

  /** 逐 turn 的 usage 录制（报告/成本对账用；回放驱动消费同一数组保真回放） */
  recordedUsages(): Array<RecordedUsage | undefined> {
    return this.usages.slice();
  }

  /** toScript + usages 一步产出（回放所需的完整产物） */
  toReplayAsset(): { script: MockScript; usages: Array<RecordedUsage | undefined> } {
    return { script: this.toScript(), usages: this.recordedUsages() };
  }

  private usages: Array<RecordedUsage | undefined> = [];
}

/* ----------------------------- 回放端 ----------------------------- */

/**
 * 回放驱动：消费 MockScript。行为对齐 server tests MockDriver
 * （逐 turn 取 steps、text 按 4 字符流式拆分、tool_call JSON 按 6 字符分片、
 * 收尾 yield usage），差异：usage 回放录制的真实值（缺省固定值）。
 * turn 越界 = 空流 + 固定 usage（诚实：录制的步数已用尽）。
 */
export class ReplayDriver implements IModelDriver {
  private turnCursor = 0;

  constructor(
    private readonly script: MockScript,
    private readonly usages: Array<RecordedUsage | undefined> = []
  ) {}

  async *generateStream(_req: ModelDriverRequest): AsyncIterable<ModelStreamChunk> {
    const steps = this.script.steps[this.turnCursor] ?? [];
    const usage = this.usages[this.turnCursor];
    this.turnCursor++;

    for (const step of steps) {
      if (step.type === "text") {
        const chunks = step.text.match(/.{1,4}/g) || (step.text ? [step.text] : []);
        for (const chunk of chunks) {
          yield { type: "text_delta", text: chunk };
        }
      } else if (step.type === "thought") {
        // thought 以 thought_delta 通道回放（与录制通道对称；agent-loop 对
        // thought/text 的归约目标不同，不可混用）
        const chunks = step.text.match(/.{1,4}/g) || (step.text ? [step.text] : []);
        for (const chunk of chunks) {
          yield { type: "thought_delta", text: chunk };
        }
      } else {
        const jsonStr = JSON.stringify(step.arguments);
        yield {
          type: "tool_call_delta",
          toolCall: { index: 0, id: step.id, name: step.name, argumentsDelta: "" },
        };
        const slices = jsonStr.match(/.{1,6}/g) || [jsonStr];
        for (const slice of slices) {
          yield {
            type: "tool_call_delta",
            toolCall: { index: 0, argumentsDelta: slice },
          };
        }
      }
    }

    yield {
      type: "usage",
      usage: usage ?? { promptTokens: 50, completionTokens: 30, totalTokens: 80 },
    };
  }
}
