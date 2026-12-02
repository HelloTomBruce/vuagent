import type { IModelDriver, ModelDriverRequest, ModelStreamChunk } from "@vuagent/server";

/**
 * 评测管道自测驱动（test-only，$0）：与 server 包 tests/helpers/mock-driver
 * 同构的脚本化驱动，但 eval 包自含（不复用 server tests 目录，保持包自含）。
 * 脚本按「generateStream 调用次数」步进——一次 turn 一步序列。
 */
export type EvalMockStep =
  | { type: "text"; text: string }
  | {
      type: "tool_call";
      id: string;
      name: string;
      arguments: Record<string, unknown>;
      /** OpenAI 风格并行调用下标：同一流内多个调用必须各不相同（同 index = 同一调用的续片） */
      index?: number;
    };

export class EvalMockDriver implements IModelDriver {
  private cursor = 0;

  constructor(private scripts: EvalMockStep[][] = []) {}

  setScript(scripts: EvalMockStep[][]): void {
    this.scripts = scripts;
    this.cursor = 0;
  }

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
