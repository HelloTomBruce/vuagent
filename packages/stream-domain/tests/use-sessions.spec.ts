/**
 * useSessions 状态恢复回归（刷新页面 / 服务重启中断 / 过期响应守卫）
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { ref } from "vue";

const mocks = vi.hoisted(() => ({
  getSessionDetail: vi.fn(),
  openSessionStream: vi.fn(),
  listSessions: vi.fn(async () => []),
}));

vi.mock("../src/api/client", () => ({
  getSessionDetail: mocks.getSessionDetail,
  openSessionStream: mocks.openSessionStream,
  listSessions: mocks.listSessions,
  createSessionApi: vi.fn(),
  deleteSessionById: vi.fn(),
  patchSession: vi.fn(),
}));

import { useChatStream } from "../src/composables/useChatStream";
import { useSessions } from "../src/composables/useSessions";

const COPY: Record<string, string> = {
  "console.sessions.turnDoneFallback": "*(本轮任务已执行完毕)*",
  "console.sessions.turnErrorFallback": "⚠️ *(此轮执行遇到错误或被中止)*",
  "console.sessions.turnRestartFallback": "⚠️ *(本地服务已重启，此轮执行已中断)*",
  "console.sessions.turnInterruptedFallback": "⚠️ *(此轮执行已中断，未正常完成)*",
};
const copy = (key: string) => COPY[key] ?? key;

function setup() {
  let sessions!: ReturnType<typeof useSessions>;
  const chat = useChatStream({
    // 与生产 Console.vue 一致：chat 读取 useSessions 暴露的同一个 activeSessionId
    getActiveSessionId: () => sessions.activeSessionId.value,
    refreshSessions: async () => {},
    scrollToBottom: () => {},
  });
  sessions = useSessions(
    {
      chat,
      isNewChat: ref(false),
      activeWorkspaceId: ref("ws-1"),
      activePermission: ref("auto"),
      getWorkspaceRootPath: () => "/tmp/ws",
      scrollToBottom: () => {},
      onActiveDeleted: () => {},
    },
    copy
  );
  return { chat, sessions };
}

const sessItem = (id: string) => ({
  id,
  workspaceId: "ws-1",
  title: id,
  status: "active" as const,
  createdAt: 1,
  updatedAt: 1,
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe("useSessions · 刷新与中断状态恢复", () => {
  it("库内残留 running 但服务端无活跃 run：呈现「已中断」而非谎称「已完成」，并恢复中止徽标", async () => {
    const { chat, sessions } = setup();
    mocks.getSessionDetail.mockResolvedValue({
      id: "s1",
      isRunning: false,
      turns: [{ id: "turn-1", prompt: "跑个命令", content: "", status: "running", cards: [], createdAt: 1 }],
    });

    await sessions.selectSession(sessItem("s1"));
    const asst = chat.chatTurns.value.find((t) => t.role === "assistant")!;
    expect(asst.content).toContain("此轮执行已中断");
    expect(asst.content).not.toContain("已执行完毕");
    expect(asst.abortedReason).toBe("process_restart");
    expect(asst.isStreaming).toBeFalsy();
  });

  it("服务重启导致的中断错误轮次：呈现重启专属提示并恢复 process_restart 徽标", async () => {
    const { chat, sessions } = setup();
    mocks.getSessionDetail.mockResolvedValue({
      id: "s1",
      isRunning: false,
      turns: [{ id: "turn-1", prompt: "hi", content: "", status: "error", errorMessage: "process_restart", cards: [], createdAt: 1 }],
    });

    await sessions.selectSession(sessItem("s1"));
    const asst = chat.chatTurns.value.find((t) => t.role === "assistant")!;
    expect(asst.content).toContain("本地服务已重启");
    expect(asst.abortedReason).toBe("process_restart");
  });

  // 计划面板水合（会话分桶 last-wins）：多轮会话刷新后显示**最新一轮**的 plan，
  // 且只补空桶（不覆盖实时快照）——回归钉：首写胜出会让最旧一轮压住新计划
  it("多轮会话水合：计划取最新一轮（last-wins），切走切回桶保留", async () => {
    const { chat, sessions } = setup();
    mocks.getSessionDetail.mockResolvedValue({
      id: "s-plan",
      isRunning: false,
      turns: [
        { id: "turn-old", prompt: "旧任务", content: "旧计划产出", status: "done", cards: [], createdAt: 1,
          plan: { title: "旧计划", steps: [{ id: "old-1", title: "旧步骤", status: "done" }] } },
        { id: "turn-new", prompt: "新任务", content: "新计划产出", status: "done", cards: [], createdAt: 2,
          plan: { title: "新计划", steps: [{ id: "new-1", title: "新步骤", status: "done" }] } },
      ],
    });

    await sessions.selectSession(sessItem("s-plan"));
    expect(chat.plan.hasSteps("s-plan")).toBe(true);
    expect(chat.planSteps.value.map((s) => s.id)).toEqual(["new-1"]);
  });

  it("历史轮次的 abortedReason=user 如实恢复（回归：此前误读 copy 函数导致徽标丢失）", async () => {
    const { chat, sessions } = setup();
    mocks.getSessionDetail.mockResolvedValue({
      id: "s1",
      isRunning: false,
      turns: [{ id: "turn-1", prompt: "hi", content: "部分输出", status: "done", abortedReason: "user", cards: [], createdAt: 1 }],
    });

    await sessions.selectSession(sessItem("s1"));
    const asst = chat.chatTurns.value.find((t) => t.role === "assistant")!;
    expect(asst.content).toBe("部分输出");
    expect(asst.abortedReason).toBe("user");
  });

  it("快速切换会话：旧会话迟到的详情响应被丢弃，不覆盖当前会话", async () => {
    const { chat, sessions } = setup();
    let resolveA!: (v: unknown) => void;
    mocks.getSessionDetail.mockImplementation((id: string) => {
      if (id === "sA") return new Promise((r) => { resolveA = r; });
      return Promise.resolve({
        id: "sB",
        isRunning: false,
        turns: [{ id: "tB", prompt: "B", content: "B 的回答", status: "done", createdAt: 1 }],
      });
    });

    const pA = sessions.selectSession(sessItem("sA"));
    await sessions.selectSession(sessItem("sB"));
    resolveA({
      id: "sA",
      isRunning: false,
      turns: [{ id: "tA", prompt: "A", content: "A 的回答", status: "done", createdAt: 1 }],
    });
    await pA;

    expect(sessions.activeSessionId.value).toBe("sB");
    expect(chat.chatTurns.value.some((t) => t.content === "B 的回答")).toBe(true);
    expect(chat.chatTurns.value.some((t) => t.content === "A 的回答")).toBe(false);
  });

  it("运行中轮次行 + 服务端确认仍在执行：不重复推送提问、不出假「已完成」气泡（评审 Required 回归）", async () => {
    const { chat, sessions } = setup();
    mocks.getSessionDetail.mockResolvedValue({
      id: "s1",
      isRunning: true,
      activeRun: { prompt: "进行中的提问", startedAt: 1 },
      turns: [{ id: "turn-run", prompt: "进行中的提问", content: "", status: "running", cards: [], createdAt: 1 }],
    });
    let closeStream!: () => void;
    mocks.openSessionStream.mockResolvedValue(
      new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(new TextEncoder().encode('data: {"type":"text_delta","delta":"实时输出"}\n\n'));
            closeStream = () => c.close();
          },
        })
      )
    );

    await sessions.selectSession(sessItem("s1"));
    await vi.waitFor(() => {
      const asst = chat.chatTurns.value.find((t) => t.role === "assistant" && t.content.includes("实时输出"));
      expect(asst).toBeDefined();
    });

    // 提问只出现一次（activeRun 渲染），running 行不再重复推送
    const prompts = chat.chatTurns.value.filter((t) => t.role === "user" && t.content === "进行中的提问");
    expect(prompts).toHaveLength(1);
    // 无假「已完成」气泡
    expect(chat.chatTurns.value.some((t) => t.content.includes("已执行完毕"))).toBe(false);
    expect(chat.chatTurns.value.some((t) => t.content.includes("已中断"))).toBe(false);

    closeStream();
    await vi.waitFor(() => expect(chat.isRunning.value).toBe(false));
  });

  it("活跃运行中会话：连接 /stream 断点重连并置 isStreaming", async () => {
    const { chat, sessions } = setup();
    mocks.getSessionDetail.mockResolvedValue({
      id: "s1",
      isRunning: true,
      activeRun: { prompt: "进行中", startedAt: 1 },
      turns: [],
    });
    let closeStream!: () => void;
    mocks.openSessionStream.mockResolvedValue(
      new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(new TextEncoder().encode('data: {"type":"text_delta","delta":"续传"}\n\n'));
            closeStream = () => c.close();
          },
        })
      )
    );

    await sessions.selectSession(sessItem("s1"));
    // 统一订阅架构：resume 挂持久订阅（fromSeq=undefined 首挂），事件自建 assistant turn
    expect(mocks.openSessionStream).toHaveBeenCalledWith("s1", expect.any(Function), undefined);
    await vi.waitFor(() => {
      const asst = chat.chatTurns.value.find((t) => t.role === "assistant")!;
      expect(asst.content).toContain("续传");
    });
    expect(chat.isRunning.value).toBe(true);

    closeStream();
    await vi.waitFor(() => expect(chat.isRunning.value).toBe(false));
  });
});
