/**
 * 持久订阅重放去重（乐观 turn id 对齐修复，2026-12-28）：
 * sendPrompt 的乐观 assistant turn id 是前端时间戳（turn-asst-<Date.now()>），
 * turn_start 绑定时对齐为服务端 turnId（turn-asst-<event.turnId>）——
 * 否则 [DONE] 后 idle 重开 / HMR 全量重放时，resolvePersistentTurn 的查重
 * （按服务端 id 构造 existingId）必失配，同一轮次被 append 成双胞胎气泡。
 */
import { describe, it, expect, vi } from "vitest";
import { useChatStream } from "../src/composables/useChatStream";

vi.mock("../src/api/client", () => ({
  openChatStream: vi.fn(),
  openSessionStream: vi.fn(),
  abortSession: vi.fn(),
}));

describe("useChatStream · 重放去重（乐观 turn id 对齐）", () => {
  it("turn_start 绑定后 id 对齐服务端 turnId；[DONE] 后同 turnId 重放复用不新建", async () => {
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const { openSessionStream, openChatStream } = await import("../src/api/client");
    (openSessionStream as ReturnType<typeof vi.fn>).mockResolvedValue(
      new Response(
        new ReadableStream<Uint8Array>({
          start(c) {
            controller = c;
          },
        })
      )
    );
    // POST 挂起（响应体后台耗尽路径不触发）
    (openChatStream as ReturnType<typeof vi.fn>).mockResolvedValue(
      new Response(new ReadableStream<Uint8Array>({ start() {} }))
    );

    const chat = useChatStream({
      getActiveSessionId: () => "s1",
      refreshSessions: async () => {},
      scrollToBottom: () => {},
    });

    await chat.sendPrompt("没有了", {
      sessionId: "s1",
      workspaceId: "ws-1",
      permission: "review",
    });
    const optimistic = chat.chatTurns.value.find((t) => t.role === "assistant")!;
    expect(optimistic.id).toMatch(/^turn-asst-\d+$/); // 绑定前：前端时间戳 id

    const enc = new TextEncoder();
    const srvTurnId = "turn-1798451703229-fc6b";
    // ① 实时路径：turn_start 绑定乐观 turn → id 对齐服务端 turnId
    controller.enqueue(
      enc.encode(`data: {"type":"turn_start","turnId":"${srvTurnId}","startedAt":1}\n\n`)
    );
    await vi.waitFor(() => {
      expect(optimistic.id).toBe(`turn-asst-${srvTurnId}`);
    });
    controller.enqueue(enc.encode('data: {"type":"text_delta","delta":"好的，规范已对齐"}\n\n'));
    controller.enqueue(
      enc.encode('data: {"type":"turn_end","stepCount":1,"durationMs":3029}\n\n')
    );
    controller.enqueue(enc.encode("data: [DONE]\n\n"));
    await vi.waitFor(() => {
      expect(
        chat.chatTurns.value.find((t) => t.role === "assistant")?.isStreaming
      ).toBe(false);
    });

    // ② 重放路径（idle 重开 / HMR 全量重放）：liveTurn 已清，同 turnId turn_start
    //    再次到达——修复前：查重失配 append 双胞胎；修复后：命中复用重置，仍一条
    const before = chat.chatTurns.value.length;
    controller.enqueue(
      enc.encode(`data: {"type":"turn_start","turnId":"${srvTurnId}","startedAt":1}\n\n`)
    );
    controller.enqueue(enc.encode('data: {"type":"text_delta","delta":"好的，规范已对齐"}\n\n'));
    controller.enqueue(
      enc.encode('data: {"type":"turn_end","stepCount":1,"durationMs":3029}\n\n')
    );
    await new Promise((r) => setTimeout(r, 50));

    const assistants = chat.chatTurns.value.filter((t) => t.role === "assistant");
    expect(chat.chatTurns.value.length).toBe(before); // 没有新增任何 turn
    expect(assistants).toHaveLength(1);
    expect(assistants[0].content).toBe("好的，规范已对齐"); // 内容重置重建，未翻倍
  });

  it("乱序首事件（text_delta 先于 turn_start）消费 bind 后，turn_start 早退分支仍对齐 id", async () => {
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const { openSessionStream, openChatStream } = await import("../src/api/client");
    (openSessionStream as ReturnType<typeof vi.fn>).mockResolvedValue(
      new Response(
        new ReadableStream<Uint8Array>({
          start(c) {
            controller = c;
          },
        })
      )
    );
    (openChatStream as ReturnType<typeof vi.fn>).mockResolvedValue(
      new Response(new ReadableStream<Uint8Array>({ start() {} }))
    );

    const chat = useChatStream({
      getActiveSessionId: () => "s1",
      refreshSessions: async () => {},
      scrollToBottom: () => {},
    });
    await chat.sendPrompt("没有了", {
      sessionId: "s1",
      workspaceId: "ws-1",
      permission: "review",
    });
    const optimistic = chat.chatTurns.value.find((t) => t.role === "assistant")!;
    expect(optimistic.id).toMatch(/^turn-asst-\d+$/);

    const enc = new TextEncoder();
    const srvTurnId = "turn-1798451703229-fc6b";
    // ① 乱序：text_delta 先于 turn_start 到达（重放从中间恢复）——bind 被提前消费
    controller.enqueue(enc.encode('data: {"type":"text_delta","delta":"好的"}\n\n'));
    await vi.waitFor(() => {
      expect(
        chat.chatTurns.value.find((t) => t.role === "assistant")?.content
      ).toBe("好的");
    });
    // ② 真正 turn_start 到达：早退分支（liveTurn 已置位）——id 必须被对齐
    controller.enqueue(
      enc.encode(`data: {"type":"turn_start","turnId":"${srvTurnId}","startedAt":1}\n\n`)
    );
    await vi.waitFor(() => {
      expect(optimistic.id).toBe(`turn-asst-${srvTurnId}`);
    });
    controller.enqueue(enc.encode('data: {"type":"text_delta","delta":"，规范已对齐"}\n\n'));
    controller.enqueue(enc.encode('data: {"type":"turn_end","stepCount":1,"durationMs":100}\n\n'));
    controller.enqueue(enc.encode("data: [DONE]\n\n"));
    await vi.waitFor(() => {
      expect(
        chat.chatTurns.value.find((t) => t.role === "assistant")?.isStreaming
      ).toBe(false);
    });

    // ③ 重放同 turnId turn_start：查重命中复用，不产生双胞胎
    const before = chat.chatTurns.value.length;
    controller.enqueue(
      enc.encode(`data: {"type":"turn_start","turnId":"${srvTurnId}","startedAt":1}\n\n`)
    );
    controller.enqueue(enc.encode('data: {"type":"text_delta","delta":"x"}\n\n'));
    await new Promise((r) => setTimeout(r, 50));
    expect(chat.chatTurns.value.length).toBe(before);
    expect(chat.chatTurns.value.filter((t) => t.role === "assistant")).toHaveLength(1);
  });
});
