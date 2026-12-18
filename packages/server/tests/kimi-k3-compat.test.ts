/**
 * Kimi K3 官方契约对齐：请求参数清洗 + 跨 chunk <think> 解析 + 保留式思考回传
 */
import { describe, it, expect } from "vitest";
import { OpenAICompatibleDriver } from "../src/adapters/openai-driver.js";

function sseResponse(chunks: string[]): Response {
  const enc = new TextEncoder();
  return new Response(
    new ReadableStream({
      start(c) {
        for (const ch of chunks) c.enqueue(enc.encode(ch));
        c.close();
      },
    }),
    { status: 200, headers: { "content-type": "text/event-stream" } }
  );
}

const chunk = (delta: Record<string, unknown>) =>
  `data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`;

describe("Kimi K3 请求参数清洗", () => {
  it("剔除冲突的 temperature/top_p/惩罚项/thinking，并将 reasoning_effort=medium 映射为 high", async () => {
    let body: Record<string, unknown> = {};
    const fetchImpl = (async (_url: unknown, init?: { body?: string }) => {
      body = JSON.parse(String(init?.body));
      return sseResponse([chunk({ content: "ok" }), "data: [DONE]\n\n"]);
    }) as typeof fetch;

    const driver = new OpenAICompatibleDriver("sk", "https://api.moonshot.cn/v1", {
      fetchImpl,
      resilience: false,
    });
    for await (const _ of driver.generateStream({
      model: "kimi-k3",
      messages: [{ role: "user", content: "hi" }],
      parameters: {
        temperature: 0.2,
        top_p: 0.5,
        presence_penalty: 0.3,
        thinking: { type: "enabled" },
        reasoning_effort: "medium",
      },
    })) void _;

    expect(body.temperature).toBeUndefined();
    expect(body.top_p).toBeUndefined();
    expect(body.presence_penalty).toBeUndefined();
    expect(body.thinking).toBeUndefined();
    expect(body.reasoning_effort).toBe("high");
  });

  it("reasoning_effort=max 原样保留；非 Kimi 模型不受影响", async () => {
    let bodies: Array<Record<string, unknown>> = [];
    const fetchImpl = (async (_url: unknown, init?: { body?: string }) => {
      bodies.push(JSON.parse(String(init?.body)));
      return sseResponse([chunk({ content: "ok" }), "data: [DONE]\n\n"]);
    }) as typeof fetch;
    const driver = new OpenAICompatibleDriver("sk", "https://api.moonshot.cn/v1", {
      fetchImpl,
      resilience: false,
    });

    for await (const _ of driver.generateStream({
      model: "kimi-k3",
      messages: [],
      parameters: { temperature: 1.0, reasoning_effort: "max" },
    })) void _;
    for await (const _ of driver.generateStream({
      model: "gpt-4o",
      messages: [],
      parameters: { temperature: 0.2 },
    })) void _;

    expect(bodies[0]).toMatchObject({ temperature: 1.0, reasoning_effort: "max" });
    expect(bodies[1]).toMatchObject({ temperature: 0.2 });
  });
});

describe("思考增量解析（跨 chunk <think> 与 reasoning_details）", () => {
  it("标签被拆到多个 chunk 时仍能正确分离思考与正文，不泄漏标签", async () => {
    const driver = new OpenAICompatibleDriver("sk", "https://api.moonshot.cn/v1", {
      resilience: false,
      fetchImpl: (async () =>
        sseResponse([
          chunk({ content: "前言<" }),
          chunk({ content: "th" }),
          chunk({ content: "ink>秘密思考</" }),
          chunk({ content: "think>正文" }),
          "data: [DONE]\n\n",
        ])) as typeof fetch,
    });

    const thoughts: string[] = [];
    const texts: string[] = [];
    for await (const c of driver.generateStream({ model: "kimi-k3", messages: [] })) {
      if (c.type === "thought_delta") thoughts.push(c.text ?? "");
      if (c.type === "text_delta") texts.push(c.text ?? "");
    }
    expect(thoughts.join("")).toBe("秘密思考");
    expect(texts.join("")).toBe("前言正文");
  });

  it("流结束时暂扣的残缺标签字符被冲刷，不丢字（如以 <thi 结尾的非标签正文）", async () => {
    const driver = new OpenAICompatibleDriver("sk", "https://api.moonshot.cn/v1", {
      resilience: false,
      fetchImpl: (async () =>
        sseResponse([chunk({ content: "比较 a<thi 与 b" }), "data: [DONE]\n\n"])) as typeof fetch,
    });
    const texts: string[] = [];
    for await (const c of driver.generateStream({ model: "kimi-k3", messages: [] })) {
      if (c.type === "text_delta") texts.push(c.text ?? "");
    }
    expect(texts.join("")).toBe("比较 a<thi 与 b");
  });

  it("Kimi reasoning_content 与 OpenRouter reasoning_details 均映射为 thought_delta", async () => {
    const driver = new OpenAICompatibleDriver("sk", "https://api.moonshot.cn/v1", {
      resilience: false,
      fetchImpl: (async () =>
        sseResponse([
          chunk({ reasoning_content: "第一段" }),
          chunk({ reasoning_details: [{ type: "reasoning.text", text: "第二段" }] }),
          chunk({ content: "答案" }),
          "data: [DONE]\n\n",
        ])) as typeof fetch,
    });
    const thoughts: string[] = [];
    for await (const c of driver.generateStream({ model: "kimi-k3", messages: [] })) {
      if (c.type === "thought_delta") thoughts.push(c.text ?? "");
    }
    expect(thoughts.join("")).toBe("第一段第二段");
  });

  it("单 chunk 含完整 <think>…</think> 对：正确分离，标签不泄漏（评审 Required 回归）", async () => {
    const driver = new OpenAICompatibleDriver("sk", "https://api.moonshot.cn/v1", {
      resilience: false,
      fetchImpl: (async () =>
        sseResponse([chunk({ content: "<think>reason</think>Answer." }), "data: [DONE]\n\n"])) as typeof fetch,
    });
    const thoughts: string[] = [];
    const texts: string[] = [];
    for await (const c of driver.generateStream({ model: "kimi-k3", messages: [] })) {
      if (c.type === "thought_delta") thoughts.push(c.text ?? "");
      if (c.type === "text_delta") texts.push(c.text ?? "");
    }
    expect(thoughts.join("")).toBe("reason");
    expect(texts.join("")).toBe("Answer.");
  });

  it("reasoning_content 经 compactor sanitize/compact 往返后保留（保留式思考回传契约）", async () => {
    const { ContextCompactor } = await import("../src/core/context-compactor.js");
    const compactor = new ContextCompactor();
    const messages = [
      { role: "system" as const, content: "sys" },
      { role: "user" as const, content: "问题" },
      { role: "assistant" as const, content: "思考后回答", reasoning_content: "这是思考过程" },
      { role: "user" as const, content: "追问" },
    ];
    for (const out of [compactor.sanitize(messages), compactor.compact(messages, { maxTokens: 50_000 })]) {
      const echoed = out.find((m) => m.role === "assistant" && m.content === "思考后回答");
      expect(echoed?.reasoning_content).toBe("这是思考过程");
    }
  });
});

describe("finish_reason 透传（length 截断感知）", () => {
  it("finish_reason=length → done 携带 finish=length（调用方不得静默标 natural）", async () => {
    const driver = new OpenAICompatibleDriver("sk", "https://api.moonshot.cn/v1", {
      resilience: false,
      fetchImpl: (async () =>
        sseResponse([
          chunk({ content: "好的，我先看一下。" }),
          'data: {"choices":[{"delta":{},"finish_reason":"length"}]}\n\n',
          "data: [DONE]\n\n",
        ])) as typeof fetch,
    });
    let finish: string | undefined;
    for await (const c of driver.generateStream({ model: "kimi-k3", messages: [] })) {
      if (c.type === "done") finish = c.finish;
    }
    expect(finish).toBe("length");
  });

  it("静默断流（无 [DONE] 无 finish_reason 直接断开）→ done 携带 finish=eof", async () => {
    const driver = new OpenAICompatibleDriver("sk", "https://api.moonshot.cn/v1", {
      resilience: false,
      fetchImpl: (async () =>
        sseResponse([chunk({ content: "部分输出" })])) as typeof fetch,
    });
    let finish: string | undefined;
    for await (const c of driver.generateStream({ model: "kimi-k3", messages: [] })) {
      if (c.type === "done") finish = c.finish;
    }
    expect(finish).toBe("eof");
  });

  it("无 [DONE] 但最后 chunk 带 finish_reason → done 透传该原因（不落 eof）", async () => {
    const driver = new OpenAICompatibleDriver("sk", "https://api.moonshot.cn/v1", {
      resilience: false,
      fetchImpl: (async () =>
        sseResponse([
          chunk({ content: "完整输出" }),
          'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
        ])) as typeof fetch,
    });
    let finish: string | undefined;
    for await (const c of driver.generateStream({ model: "kimi-k3", messages: [] })) {
      if (c.type === "done") finish = c.finish;
    }
    expect(finish).toBe("stop");
  });
});
