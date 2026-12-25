import { beforeEach, describe, expect, it, vi } from "vitest";
// rAF 手动帧队列（node 环境无原生 rAF——stub 后合帧路径激活，可观测批帧行为）
const frameQueue: FrameRequestCallback[] = [];
let frameSeq = 0;
vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
  frameQueue.push(cb);
  return ++frameSeq;
});
vi.stubGlobal("cancelAnimationFrame", () => {});

const { openChatStream, openSessionStream } = vi.hoisted(() => ({
  openChatStream: vi.fn(),
  openSessionStream: vi.fn(),
}));

vi.mock("../src/api/client", () => ({
  openChatStream,
  openSessionStream,
  abortSession: vi.fn(async () => {}),
}));

import { ref } from "vue";
import { useChatStream } from "../src/composables/useChatStream";
import type { TurnView } from "../src/types";

/** 构造 SSE Response（chunk 数组按序推送后收尾） */
function sseResponse(chunks: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(stream, { status: 200 });
}

function setup(scrollToBottom?: ReturnType<typeof vi.fn>) {
  frameQueue.length = 0;
  const chat = useChatStream({
    getActiveSessionId: () => "sess-1",
    refreshSessions: async () => {},
    scrollToBottom: scrollToBottom ?? (() => {}),
  });
  return chat;
}

describe("useChatStream text_delta rAF 合帧（TASK-114）", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    frameQueue.length = 0;
  });

  it("同帧多次 delta 只调度一次帧（3 delta → 1 帧回调）；收尾 flush 后全文完整", async () => {
    // 统一订阅架构：POST 200 空体（discard 泵），事件经持久订阅到达
    openChatStream.mockResolvedValue(sseResponse([]));
    openSessionStream.mockImplementation(() =>
      sseResponse([
        'data: {"type":"text_delta","delta":"a"}\n\n',
        'data: {"type":"text_delta","delta":"b"}\n\n',
        'data: {"type":"text_delta","delta":"c"}\n\ndata: [DONE]\n\n',
      ])
    );
    const chat = setup();
    chat.sendPrompt("hello", { sessionId: "sess-1", workspaceId: "w", permission: "auto" });
    // 等待流被完整消费（node 微任务 + read 循环）
    await new Promise((r) => setTimeout(r, 10));

    const assistantTurn = chat.chatTurns.value.find((t) => t.role === "assistant") as TurnView;
    // 合帧证据：3 条 delta 只入队 1 次帧回调
    expect(frameQueue.length).toBe(1);
    // [DONE] 收尾 flush 同步提交：全文完整无丢字
    expect(assistantTurn.content).toBe("abc");
  });

  it("sendPrompt 入列恰好一次：1 user + 1 assistant，assistant 不双份（R8 回归）", async () => {
    openChatStream.mockResolvedValue(sseResponse([]));
    openSessionStream.mockImplementation(() =>
      sseResponse(['data: {"type":"text_delta","delta":"x"}\n\ndata: [DONE]\n\n'])
    );
    const chat = setup();
    chat.sendPrompt("hello", { sessionId: "sess-1", workspaceId: "w", permission: "auto" });
    await new Promise((r) => setTimeout(r, 10));

    // 回归背景：TASK-113 抽取时 sendPrompt 手动 push 后又调 appendReactiveTurn
    // 二次入列，同一 assistant turn 渲染两份（双思考过程）。
    const turns = chat.chatTurns.value;
    expect(turns.map((t) => t.role)).toEqual(["user", "assistant"]);
    const assistantTurns = turns.filter((t) => t.role === "assistant");
    expect(assistantTurns).toHaveLength(1);
    expect(assistantTurns[0]!.content).toBe("x");
  });

  it("钉底跟随：流式增量（text_delta/thought_delta）期间 scrollToBottom 被调用（R9 回归）", async () => {
    openChatStream.mockResolvedValue(sseResponse([]));
    openSessionStream.mockImplementation(() =>
      sseResponse([
        'data: {"type":"thought_delta","delta":"思考中"}\n\n',
        'data: {"type":"text_delta","delta":"a"}\n\n',
        'data: {"type":"text_delta","delta":"b"}\n\ndata: [DONE]\n\n',
      ])
    );
    const scrollToBottom = vi.fn();
    const chat = setup(scrollToBottom);
    chat.sendPrompt("hello", { sessionId: "sess-1", workspaceId: "w", permission: "auto" });
    await new Promise((r) => setTimeout(r, 10));

    // 回归背景：scrollToBottom 只在发送（force）与流结束 finally 被调，流式增量让
    // 内容长高时无人回底——钉底用户停在发送瞬间的画面。修复后每次归约都请求回底
    // （thought_delta 主路径 1 次 + 合帧 commit 1 次），实际滚动由 useStickToBottom
    // 的 rAF 合帧与 isPinned 门控兜底
    expect(scrollToBottom.mock.calls.length).toBeGreaterThanOrEqual(2);
    // 发送时还有一次 force 回底
    expect(scrollToBottom).toHaveBeenCalledWith({ force: true });
    // usage/traj 不影响消息流高度：不应触发回底
    openSessionStream.mockImplementation(() =>
      sseResponse([
        // 真实事件序：turn_start 先行（持久订阅路径，绑定乐观 turn 并回底一次）
        'data: {"type":"turn_start","turnId":"t-u2","seq":1,"startedAt":1}\n\n',
        'data: {"type":"usage","totalTokens":1}\n\n',
        'data: {"type":"traj","event":{"kind":"llm_call"}}\n\ndata: [DONE]\n\n',
      ])
    );
    const before = scrollToBottom.mock.calls.length;
    const chat2 = setup(scrollToBottom);
    chat2.sendPrompt("m", { sessionId: "sess-1", workspaceId: "w", permission: "auto" });
    await new Promise((r) => setTimeout(r, 10));
    // 只多出结构性两次：发送 force + 流结束 finally（usage/traj 各自提前 return，
    // 不产生回底调用——若实现回归为 usage/traj 也回底，这里会变成 before+3）
    expect(scrollToBottom.mock.calls.length).toBe(before + 2);
  });

  it("text/thought 交错：非文本事件前 flush 已收文本（保序）", async () => {
    openChatStream.mockResolvedValue(sseResponse([]));
    openSessionStream.mockImplementation(() =>
      sseResponse([
        'data: {"type":"text_delta","delta":"a"}\n\n',
        'data: {"type":"thought_delta","delta":"thinking"}\n\n',
        'data: {"type":"text_delta","delta":"b"}\n\ndata: [DONE]\n\n',
      ])
    );
    const chat = setup();
    chat.sendPrompt("hello", { sessionId: "sess-1", workspaceId: "w", permission: "auto" });
    await new Promise((r) => setTimeout(r, 10));

    const assistantTurn = chat.chatTurns.value.find((t) => t.role === "assistant") as TurnView;
    // thought 到达前 flush "a"，之后 "b" 入缓冲随收尾提交——正文序保持 a→b
    expect(assistantTurn.content).toBe("ab");
    expect(assistantTurn.thought).toBe("thinking");
  });

  it("server 起源轮（envoy auto-turn）：不经 sendPrompt，assistant 轮由持久订阅 turn_start 重建", async () => {
    // 纯 auto-turn 场景：无本地 user 轮，事件全走持久订阅
    openChatStream.mockResolvedValue(sseResponse([]));
    openSessionStream.mockImplementation(() =>
      sseResponse([
        'data: {"type":"turn_start","turnId":"t-auto","seq":2,"startedAt":1}\n\n',
        'data: {"type":"text_delta","delta":"收到，已确认产物"}\n\ndata: [DONE]\n\n',
      ])
    );
    const chat = setup();
    chat.ensurePersistentStream("sess-1");
    await new Promise((r) => setTimeout(r, 10));

    const turns = chat.chatTurns.value;
    expect(turns.map((t) => t.role)).toEqual(["assistant"]);
    const assistantTurn = turns[0] as TurnView;
    expect(assistantTurn.content).toBe("收到，已确认产物");
    chat.detachPersistentStream();
  });

  it("缺陷回归（2026-12-25 特使后消息重复 9 条）：同 turnId 全量重放不重复建轮、内容不双份", async () => {
    // 模拟心跳重连拿到全量重放（服务端换代兜底路径）：第一次挂载建轮，
    // 第二次挂载重放相同 turnId 的 turn_start → 必须复用已存在的轮，不重复 append
    openChatStream.mockResolvedValue(sseResponse([]));
    openSessionStream.mockImplementation(() =>
      sseResponse([
        'data: {"type":"turn_start","turnId":"t-dup","seq":2,"startedAt":1}\n\n',
        'data: {"type":"text_delta","delta":"你好"}\n\ndata: [DONE]\n\n',
      ])
    );
    const chat = setup();
    chat.ensurePersistentStream("sess-dup-replay");
    await new Promise((r) => setTimeout(r, 10));
    chat.detachPersistentStream();
    chat.ensurePersistentStream("sess-dup-replay"); // 第二次全量重放
    await new Promise((r) => setTimeout(r, 10));

    const assistants = chat.chatTurns.value.filter((t) => t.role === "assistant");
    expect(assistants).toHaveLength(1);
    expect(assistants[0]!.content).toBe("你好");
    chat.detachPersistentStream();
  });

  it("多会话并行流式：按 turn 分键互不串字", async () => {
    openChatStream.mockResolvedValue(sseResponse([]));
    openSessionStream.mockImplementation((sid: string) =>
      sseResponse(
        sid === "sess-a"
          ? [
              'data: {"type":"text_delta","delta":"A1"}\n\n',
              'data: {"type":"text_delta","delta":"A2"}\n\ndata: [DONE]\n\n',
            ]
          : ['data: {"type":"text_delta","delta":"B1"}\n\ndata: [DONE]\n\n']
      )
    );
    const chat = setup();
    chat.sendPrompt("p1", { sessionId: "sess-a", workspaceId: "w", permission: "auto" });
    chat.sendPrompt("p2", { sessionId: "sess-b", workspaceId: "w", permission: "auto" });
    await new Promise((r) => setTimeout(r, 15));

    const contents = chat.chatTurns.value
      .filter((t) => t.role === "assistant")
      .map((t) => t.content);
    expect(contents).toContain("A1A2"); // 会话 A 文本完整
    expect(contents).toContain("B1"); // 会话 B 文本完整（未串入 A 的缓冲）
  });
});

describe("isRunning 派生语义（registry 单一事实源，防镜像失同步回归）", () => {
  it("新建会话视图（activeId 为空）永远 false；跟随 registry 记帐与激活会话变化", () => {
    // 契约：getActiveSessionId 必须响应式读取（Console.vue 传 () => activeSessionId.value），
    // 派生 computed 依赖它感知会话切换；非响应式 getter 会静默 stale
    const activeSessionId = ref("");
    const chat = useChatStream({
      getActiveSessionId: () => activeSessionId.value,
      refreshSessions: async () => {},
      scrollToBottom: () => {},
    });
    // 回归背景：曾经的镜像 ref 在「会话流式中切新建会话」时残留 true，
    // 新视图 Composer 被禁用且后台流收尾无法复位（""≠目标）。派生后语义钉死：
    // activeId 为空 → 无论 registry 里谁在跑，isRunning 恒为 false
    chat.sessionRunningMap.set("sess-a", true);
    expect(chat.isRunning.value).toBe(false);

    // 切到空闲会话 → false
    activeSessionId.value = "sess-b";
    expect(chat.isRunning.value).toBe(false);

    // 切到运行中会话 → true（selectSession 秒级恢复路径语义，无需手工回写）
    activeSessionId.value = "sess-a";
    expect(chat.isRunning.value).toBe(true);

    // 后台流收尾（markStopped / map 归 false）→ 派生自动翻转
    chat.sessionRunningMap.set("sess-a", false);
    expect(chat.isRunning.value).toBe(false);
  });

  it("流式连接建立即运行：markRunning 同步生效；流收尾自动归位（无需镜像回写）", async () => {
    openChatStream.mockResolvedValue(
      sseResponse(['data: {"type":"text_delta","delta":"x"}\n\ndata: [DONE]\n\n'])
    );
    const activeSessionId = ref("");
    const chat = useChatStream({
      getActiveSessionId: () => activeSessionId.value,
      refreshSessions: async () => {},
      scrollToBottom: () => {},
    });
    // 模拟 handleSend：先切激活会话再发起流
    activeSessionId.value = "sess-new";
    chat.sendPrompt("hello", { sessionId: "sess-new", workspaceId: "w", permission: "auto" });
    // markRunning 在 connectToSessionStream 顶部同步执行
    expect(chat.isRunning.value).toBe(true);
    await new Promise((r) => setTimeout(r, 10));
    // 流收尾 markStopped → 派生自动归位
    expect(chat.isRunning.value).toBe(false);
  });
});
