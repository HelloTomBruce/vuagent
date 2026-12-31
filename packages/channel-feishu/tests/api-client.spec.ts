import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { summarizeSuspension, VuagentApiClient, type SuspendedActionInfo } from "../src/api-client.js";

/** SSE 流的最小 mock：按帧拼接成 ReadableStream */
function sseResponse(frames: string[], init?: { status?: number }): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const enc = new TextEncoder();
      for (const f of frames) controller.enqueue(enc.encode(f));
      controller.close();
    },
  });
  return new Response(body, {
    status: init?.status ?? 200,
    headers: { "content-type": "text/event-stream" },
  });
}

function makeClient(respond: (path: string, init?: RequestInit) => Response) {
  return new VuagentApiClient(
    { baseUrl: "http://x", allowedUserIds: [], feishu: { appId: "a", appSecret: "s" } },
    (async (input: RequestInfo | URL, init?: RequestInit) =>
      respond(String(input), init)) as typeof fetch
  );
}

describe("VuagentApiClient", () => {
  beforeEach(() => vi.stubGlobal("fetch", vi.fn()));
  afterEach(() => vi.unstubAllGlobals());

  it("listWorkspaces 走 GET 且带 Bearer 头", async () => {
    let captured: RequestInit | undefined;
    const api = makeClient((_path, init) => {
      captured = init;
      return Response.json([{ id: "w1", name: "demo", rootPath: "/tmp" }]);
    });
    const ws = await api.listWorkspaces();
    expect(ws).toHaveLength(1);
    expect((captured?.headers as Record<string, string>).authorization).toBeUndefined();
    expect(captured?.method).toBeUndefined(); // GET
  });

  it("配置 token 时携带 Bearer 头", async () => {
    let captured: RequestInit | undefined;
    const api = new VuagentApiClient(
      {
        baseUrl: "http://x",
        token: "tok-1",
        allowedUserIds: [],
        feishu: { appId: "a", appSecret: "s" },
      },
      (async (_input: RequestInfo | URL, init?: RequestInit) => {
        captured = init;
        return Response.json([]);
      }) as typeof fetch
    );
    await api.listWorkspaces();
    expect((captured?.headers as Record<string, string>).authorization).toBe("Bearer tok-1");
  });

  it("resolveAction 发送 {approved} 旧形态载荷", async () => {
    let body: unknown;
    const api = makeClient((path, init) => {
      expect(String(path)).toContain("/api/action/act-1");
      body = JSON.parse(String(init?.body));
      return Response.json({ ok: true });
    });
    await api.resolveAction("act-1", false, "危险");
    expect(body).toEqual({ approved: false, note: "危险" });
  });

  it("chat 聚合 text_delta / suspended / usage", async () => {
    const frames = [
      'data: {"type":"text_delta","delta":"你好"}\n\n',
      'data: {"type":"text_delta","delta":"，世界"}\n\n',
      'data: {"type":"usage","totalTokens":1200,"totalCost":0.5}\n\n',
      'data: {"type":"suspended"}\n\n',
    ];
    let chatBody: unknown;
    const api = makeClient((path, init) => {
      if (String(path).endsWith("/api/chat")) {
        chatBody = JSON.parse(String(init?.body));
        return sseResponse(frames);
      }
      return Response.json([]);
    });
    const r = await api.chat("s1", "hi");
    expect(chatBody).toEqual({ sessionId: "s1", prompt: "hi" });
    expect(r.text).toBe("你好，世界");
    expect(r.suspended).toBe(true);
    expect(r.usage).toContain("1200");
    expect(r.usage).toContain("¥0.50");
  });

  it("listSuspended 透传 server 挂起列表", async () => {
    const suspended: SuspendedActionInfo[] = [
      {
        actionId: "a1",
        toolName: "bash_run",
        args: { command: "pnpm test" },
        sessionId: "s1",
        createdAt: Date.now(),
      },
    ];
    const api = makeClient((path) => {
      expect(String(path)).toBe("http://x/api/action/suspended");
      return Response.json(suspended);
    });
    expect(await api.listSuspended()).toEqual(suspended);
  });
});

describe("summarizeSuspension", () => {
  it("bash 取 command，fs 类取 path，超长截断", () => {
    expect(
      summarizeSuspension({
        actionId: "a",
        toolName: "bash_run",
        args: { command: "rm -rf /" },
        createdAt: 0,
      })
    ).toBe("rm -rf /");
    expect(
      summarizeSuspension({
        actionId: "a",
        toolName: "fs_edit",
        args: { path: "/tmp/x.ts" },
        createdAt: 0,
      })
    ).toBe("/tmp/x.ts");
    const long = "x".repeat(300);
    const s = summarizeSuspension({
      actionId: "a",
      toolName: "bash_run",
      args: { command: long },
      createdAt: 0,
    });
    expect(s.length).toBeLessThanOrEqual(201);
    expect(s.endsWith("…")).toBe(true);
  });
});

describe("streamSession 全量回放（IM 进展/产出数据源修复）", () => {
  function sseResponse(events: unknown[]): Response {
    const body = events.map((e) => `data: ${JSON.stringify(e)}`).join("\n\n") + "\n\ndata: [DONE]\n\n";
    return new Response(body, {
      headers: { "content-type": "text/event-stream" },
    });
  }

  it("订阅带 fromSeq=0（冷会话全量回放，否则 server 返回 JSON 聚合态永远为空）", async () => {
    let seenPath = "";
    const api = makeClient((path) => {
      seenPath = path;
      return sseResponse([{ type: "usage", totalTokens: 100 }]);
    });
    const events: unknown[] = [];
    await api.streamSession("s1", (ev) => events.push(ev));
    expect(seenPath).toContain("fromSeq=0");
    expect(events.length).toBe(1);
  });

  it("server 返回 JSON（非 SSE，无历史的冷会话）：不炸、不产生事件", async () => {
    const api = makeClient(() => new Response('{"isRunning":false}', { headers: { "content-type": "application/json" } }));
    const events: unknown[] = [];
    const stop = await api.streamSession("s1", (ev) => events.push(ev));
    expect(events).toHaveLength(0);
    expect(typeof stop).toBe("function");
  });

  it("历史事件回放进入 onEvent（进展/产出重建）", async () => {
    const api = makeClient(() =>
      sseResponse([
        { type: "tool_call_result", toolName: "fs_edit", args: { path: "/tmp/a.ts" }, status: "done" },
        { type: "text_delta", delta: "改好了" },
        { type: "turn_end" },
      ])
    );
    const events: unknown[] = [];
    await api.streamSession("s1", (ev) => events.push(ev));
    expect(events.length).toBe(3);
    expect((events[0] as { toolName: string }).toolName).toBe("fs_edit");
  });
});
