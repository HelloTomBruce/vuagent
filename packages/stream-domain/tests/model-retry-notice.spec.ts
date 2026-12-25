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
    // 统一订阅架构：事件经持久订阅自建 assistant turn（无乐观 turn 绑定）
    void chat.ensurePersistentStream("s1");

    const enc = new TextEncoder();
    controller.enqueue(
      enc.encode(
        'data: {"type":"traj","event":{"id":"e1","at":1,"lane":"model","role":"system","turn":1,"noticeKind":"retry","title":"模型请求异常，1.4s 后重试（第 1/2 次）"}}\n\n'
      )
    );
    await vi.waitFor(() => {
      const asst = chat.chatTurns.value.find((t) => t.role === "assistant");
      expect(asst?.statusNotice).toContain("1.4s 后重试");
    });
    const asstTurn = chat.chatTurns.value.find((t) => t.role === "assistant");
    expect(asstTurn?.content).toBe("");

    controller.enqueue(enc.encode('data: {"type":"text_delta","delta":"恢复输出"}\n\n'));
    controller.close();
    await new Promise((r) => setTimeout(r, 30));
    const asstTurn2 = chat.chatTurns.value.find((t) => t.role === "assistant");
    expect(asstTurn2?.statusNotice).toBeUndefined();
    expect(asstTurn2?.content).toBe("恢复输出");
  });
});
