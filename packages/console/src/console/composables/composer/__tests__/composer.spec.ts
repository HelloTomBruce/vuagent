/**
 * Composer 四段交互状态机单测（TASK-117 P2 验收：composer 交互逻辑首次可单测）：
 * @提及（触发/过滤/选中插入/clamp/空工作区不打开）/ 排队（入队移除/结束沿自动下发/立即发送中止降级）。
 */
import { describe, expect, it, vi } from "vitest";
import { ref, nextTick } from "vue";
import { useMentions } from "../useMentions";
import { useMessageQueue } from "../useMessageQueue";

describe("useMentions 交互契约", () => {
  function setup() {
    const composerText = ref("");
    const composerRef = ref<{ focus(): void } | null>({ focus: () => {} });
    const activeWorkspaceId = ref("ws-1");
    const fetchWorkspaceFiles = vi.fn().mockResolvedValue({
      tree: [
        { path: "src/a.ts", type: "file" },
        { path: "src/b.ts", type: "file" },
        { path: "docs", type: "dir", children: [{ path: "docs/c.md", type: "file" }] },
      ],
    });
    const m = useMentions({ composerText, composerRef, activeWorkspaceId, fetchWorkspaceFiles });
    return { composerText, composerRef, m, fetchWorkspaceFiles };
  }

  it("文本末尾 @ 触发浮层并按工作区拉取候选；继续输入过滤", async () => {
    const { composerText, m, fetchWorkspaceFiles } = setup();
    composerText.value = "看一下 ";
    composerText.value = "看一下 @";
    await nextTick();
    expect(m.mentionOpen.value).toBe(true);
    expect(fetchWorkspaceFiles).toHaveBeenCalledWith("ws-1");
    await vi.waitFor(() => expect(m.mentionOptions.value).toHaveLength(3));
    composerText.value = "看一下 @a";
    await nextTick();
    expect(m.mentionOptions.value).toEqual(["src/a.ts"]); // 候选即路径字符串
  });

  it("选中后以 @path 内联令牌替换末尾 query 并登记 referencedFiles；Esc 关闭", () => {
    const { composerText, m } = setup();
    composerText.value = "看一下 @sr";
    m.onMentionPick("src/a.ts");
    expect(composerText.value).toBe("看一下 @src/a.ts ");
    expect(m.referencedFiles.has("src/a.ts")).toBe(true);
    expect(m.mentionOpen.value).toBe(false);
    // Esc 路径：打开态直接关闭
    composerText.value = "再 @";
    m.onMentionKeydown(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(m.mentionOpen.value).toBe(false);
  });

  it("无工作区/无触发符不打开浮层", async () => {
    const composerText = ref("纯文本");
    const m = useMentions({
      composerText,
      composerRef: ref(null),
      activeWorkspaceId: ref(""),
      fetchWorkspaceFiles: vi.fn(),
    });
    composerText.value = "看一下 @";
    await nextTick();
    expect(m.mentionOpen.value).toBe(false); // activeWorkspaceId 为空不打开
  });
});

describe("useMessageQueue 排队契约", () => {
  function setup(initialRunning = true) {
    const isRunning = ref(initialRunning);
    const isNewChat = ref(false);
    const onSend = vi.fn();
    const onStop = vi.fn().mockResolvedValue(undefined);
    const takeQueuedAttachments = vi.fn().mockReturnValue({ atts: [], texts: new Map(), images: new Map(), files: new Map() });
    const disposeAttachments = vi.fn();
    const q = useMessageQueue({ isRunning, isNewChat, onSend, onStop, takeQueuedAttachments, disposeAttachments });
    return { isRunning, onSend, onStop, disposeAttachments, takeQueuedAttachments, q };
  }

  it("入队 + 移除（附件快照取用被调用）", () => {
    const { q, takeQueuedAttachments, disposeAttachments } = setup(false);
    q.enqueueMessage("消息一");
    expect(q.messageQueue.value).toHaveLength(1);
    q.onQueueRemove(0);
    expect(q.messageQueue.value).toHaveLength(0);
    expect(takeQueuedAttachments).toHaveBeenCalledTimes(1);
    expect(disposeAttachments).toHaveBeenCalledTimes(1);
  });

  it("运行结束沿自动下发队首（400ms 缓冲后 onSend 携带 queueItemId）", async () => {
    vi.useFakeTimers();
    const { isRunning, onSend, q } = setup(true);
    q.enqueueMessage("排队的消息");
    isRunning.value = false; // 结束沿
    await vi.advanceTimersByTimeAsync(500);
    expect(onSend).toHaveBeenCalledWith("排队的消息", expect.any(String));
    expect(q.messageQueue.value).toHaveLength(0);
    vi.useRealTimers();
  });

  it("立即发送：运行中 → 插回队首 + 中止（降级语义）；空闲 → 直接下发", async () => {
    const running = setup(true);
    running.q.enqueueMessage("要立即发的");
    await running.q.onQueueSendImmediately(0);
    expect(running.onStop).toHaveBeenCalled();
    expect(running.q.messageQueue.value[0]?.text).toBe("要立即发的"); // 中止失败降级为插队

    const idle = setup(false);
    idle.q.enqueueMessage("空闲直发");
    await idle.q.onQueueSendImmediately(0);
    expect(idle.onSend).toHaveBeenCalledWith("空闲直发", expect.any(String));
    expect(idle.q.messageQueue.value).toHaveLength(0);
  });
});
