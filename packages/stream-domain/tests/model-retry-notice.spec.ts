/**
 * 前端流式指示器：模型重试/降级瞬态提示的写入与清除
 */
import { describe, it, expect, vi } from "vitest";
import { useChatStream } from "../src/composables/useChatStream";

vi.mock("../src/api/client", () => ({
  openChatStream: vi.fn(),
  openSessionStream: vi.fn(),
  abortSession: vi.fn(),
}));

describe("useChatStream · 模型重试瞬态提示", () => {
  it("收到 noticeKind=retry/fallback 的 traj 时更新 statusNotice，正文到达后清除", async () => {
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const { openSessionStream } = await import("../src/api/client");
    (openSessionStream as ReturnType<typeof vi.fn>).mockResolvedValue(
      new Response(
        new ReadableStream<Uint8Array>({
          start(c) {
            controller = c;
          },
        })
      )
    );

    const chat = useChatStream({
      getActiveSessionId: () => "s1",
      refreshSessions: async () => {},
      scrollToBottom: () => {},
    });
    const turn = {
      id: "t1",
      role: "assistant" as const,
      content: "",
      isStreaming: true,
      cards: [],
      timestamp: 1,
    };
    chat.chatTurns.value.push(turn);
    const reactiveTurn = chat.chatTurns.value[0];
    void chat.connectToSessionStream("s1", reactiveTurn, false);

    const enc = new TextEncoder();
    controller.enqueue(
      enc.encode(
        'data: {"type":"traj","event":{"id":"e1","at":1,"lane":"model","role":"system","turn":1,"noticeKind":"retry","title":"模型请求异常，1.4s 后重试（第 1/2 次）"}}\n\n'
      )
    );
    await vi.waitFor(() => {
      expect(reactiveTurn.statusNotice).toContain("1.4s 后重试");
    });
    expect(reactiveTurn.content).toBe("");

    controller.enqueue(enc.encode('data: {"type":"text_delta","delta":"恢复输出"}\n\n'));
    controller.close();
    await new Promise((r) => setTimeout(r, 30));
    expect(reactiveTurn.statusNotice).toBeUndefined();
    expect(reactiveTurn.content).toBe("恢复输出");
  });
});
