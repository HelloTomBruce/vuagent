import { describe, it, expect, beforeAll, afterEach, vi } from "vitest";
import { renderToString } from "@vue/server-renderer";
import { h } from "vue";
import {
  useAgentChat,
  VaAgentRenderer,
  getAgentComponent,
  registerAgentComponent,
  setupDefaultAgentRegistry,
  CardSkeleton,
  UIActionLocalValidationError,
} from "../src/index.js";
import { postAgentAction } from "../src/runtime/actionClient";
import type { UIActionEnvelope } from "../src/index.js";

// registry 已无模块顶层副作用：使用内置组件前必须显式初始化（useAgentChat 内部也会兜底调用）
beforeAll(() => {
  setupDefaultAgentRegistry();
});

describe("Agent Runtime - useAgentChat State Machine", () => {
  it("无 rAF 环境（Node SSR/单测）降级为同步直写：每 delta 即时可见", () => {
    // 本文件运行于 vitest node 环境：无 window/requestAnimationFrame，
    // useAgentChat 走同步降级路径（TASK-104），行为与合帧前契约一致
    expect(typeof requestAnimationFrame).toBe("undefined");

    const { messages, handleStreamEvent } = useAgentChat();
    handleStreamEvent({ type: "text_delta", messageId: "m1", delta: "同步" });
    handleStreamEvent({ type: "text_delta", messageId: "m1", delta: "直写" });

    expect(messages.value[0].blocks?.length).toBe(1);
    expect(messages.value[0].blocks?.[0]).toEqual({
      id: expect.any(String),
      kind: "text",
      content: "同步直写",
    });
  });

  it("accumulates text_delta events into contiguous text blocks", () => {
    const { messages, handleStreamEvent } = useAgentChat();

    handleStreamEvent({ type: "text_delta", messageId: "m1", delta: "Hello " });
    handleStreamEvent({ type: "text_delta", messageId: "m1", delta: "World!" });

    expect(messages.value.length).toBe(1);
    expect(messages.value[0].blocks?.length).toBe(1);
    expect(messages.value[0].blocks?.[0]).toEqual({
      id: expect.any(String),
      kind: "text",
      content: "Hello World!",
    });
  });

  it("handles component lifecycle from start to result（Harness 词表）", () => {
    const { messages, handleStreamEvent } = useAgentChat();

    // 1. tool_call_start
    handleStreamEvent({
      type: "tool_call_start",
      messageId: "m1",
      toolCallId: "call-1",
      toolName: "ui_approval_card",
    });

    let currentBlock = messages.value[0].blocks?.[0] as any;
    expect(currentBlock.status).toBe("streaming");
    expect(currentBlock.componentName).toBe("ui_approval_card");

    // 2. tool_call_args_delta
    handleStreamEvent({
      type: "tool_call_args_delta",
      toolCallId: "call-1",
      partialArgs: { title: "发布生产" },
    });
    currentBlock = messages.value[0].blocks?.[0] as any;
    expect(currentBlock.args.title).toBe("发布生产");

    // 3. tool_call_executing
    handleStreamEvent({
      type: "tool_call_executing",
      toolCallId: "call-1",
      toolName: "ui_approval_card",
      args: { title: "发布生产", risk: "high" },
    });
    currentBlock = messages.value[0].blocks?.[0] as any;
    expect(currentBlock.status).toBe("executing");
    expect(currentBlock.args.risk).toBe("high");

    // 4. tool_call_result（普通数据载荷 → result 原样落块）
    handleStreamEvent({
      type: "tool_call_result",
      toolCallId: "call-1",
      toolName: "ui_approval_card",
      status: "done",
      data: { approved: true },
    });
    currentBlock = messages.value[0].blocks?.[0] as any;
    expect(currentBlock.status).toBe("done");
    expect(currentBlock.result).toEqual({ approved: true });
  });

  it("tool_call_result 携带 UiComponentRenderResult → componentName 替换、props 进 result", () => {
    const { messages, handleStreamEvent } = useAgentChat();

    handleStreamEvent({
      type: "tool_call_start",
      messageId: "m1",
      toolCallId: "call-render",
      toolName: "ui_metric_chart",
    });
    handleStreamEvent({
      type: "tool_call_result",
      toolCallId: "call-render",
      toolName: "ui_metric_chart",
      status: "done",
      data: {
        rendered: true,
        component: "ClusterHealthCard",
        props: { title: "集群健康度", score: 98 },
      },
    });

    const block = messages.value[0].blocks?.[0] as any;
    expect(block.status).toBe("done");
    expect(block.componentName).toBe("ClusterHealthCard");
    expect(block.result).toEqual({ title: "集群健康度", score: 98 });
  });

  it("thought_delta 累积为独立 thought 块；与 text 交错时块序正确", () => {
    const { messages, handleStreamEvent } = useAgentChat();

    handleStreamEvent({ type: "thought_delta", delta: "先看" });
    handleStreamEvent({ type: "thought_delta", delta: "部署清单" });
    handleStreamEvent({ type: "text_delta", messageId: "m1", delta: "好的，" });
    handleStreamEvent({ type: "thought_delta", delta: "，补充" });
    handleStreamEvent({ type: "text_delta", messageId: "m1", delta: "开始执行" });

    const kinds = messages.value[0].blocks?.map((b) => b.kind);
    expect(kinds).toEqual(["thought", "text", "thought", "text"]);
    expect(messages.value[0].blocks?.[0]).toMatchObject({ kind: "thought", content: "先看部署清单" });
    expect(messages.value[0].blocks?.[1]).toMatchObject({ kind: "text", content: "好的，" });
    expect(messages.value[0].blocks?.[2]).toMatchObject({ kind: "thought", content: "，补充" });
    expect(messages.value[0].blocks?.[3]).toMatchObject({ kind: "text", content: "开始执行" });
  });

  it("suspended/resumed → suspensions 挂起面：审批终态按 payload.approved 归因", () => {
    const { suspensions, handleStreamEvent } = useAgentChat();

    handleStreamEvent({
      type: "suspended",
      actionId: "act-1",
      toolName: "bash_run",
      args: { command: "kubectl apply" },
      timeoutMs: 60000,
    });
    expect(suspensions.value).toHaveLength(1);
    expect(suspensions.value[0]).toMatchObject({ actionId: "act-1", status: "pending", kind: "approval" });

    // 重复 suspended（重连重放）去重
    handleStreamEvent({
      type: "suspended",
      actionId: "act-1",
      toolName: "bash_run",
      args: { command: "kubectl apply" },
      timeoutMs: 60000,
    });
    expect(suspensions.value).toHaveLength(1);

    handleStreamEvent({ type: "resumed", actionId: "act-1", payload: { approved: true, note: "放行" } });
    expect(suspensions.value[0].status).toBe("approved");
    expect(suspensions.value[0].payload).toEqual({ approved: true, note: "放行" });
  });

  it("resumed 收口归因：timeout/aborted/cancel 信封各归其位", () => {
    const { suspensions, handleStreamEvent } = useAgentChat();
    const suspend = (id: string) =>
      handleStreamEvent({
        type: "suspended",
        actionId: id,
        toolName: "ui_form",
        args: {},
        timeoutMs: 30000,
      });

    suspend("t1");
    suspend("t2");
    suspend("t3");
    handleStreamEvent({ type: "resumed", actionId: "t1", payload: { reason: "timeout" } });
    handleStreamEvent({ type: "resumed", actionId: "t2", payload: { reason: "aborted" } });
    handleStreamEvent({ type: "resumed", actionId: "t3", payload: { envelope: { kind: "cancel" } } });
    expect(suspensions.value.map((s) => s.status)).toEqual(["timeout", "cancelled", "cancelled"]);
  });

  it("aborted → abortedReason 落值且流式态复位，跨轮不串写旧消息", () => {
    const { isStreaming, abortedReason, messages, handleStreamEvent } = useAgentChat();
    handleStreamEvent({ type: "turn_start", turnId: "t-1", startedAt: Date.now() });
    expect(isStreaming.value).toBe(true);
    handleStreamEvent({ type: "text_delta", messageId: "m1", delta: "被中止前已收文本" });
    handleStreamEvent({ type: "aborted", reason: "token_budget" });
    expect(abortedReason.value).toBe("token_budget");
    expect(isStreaming.value).toBe(false);

    // 中止后新开一轮：delta 必须落在新消息（不复用上一轮被中止的消息引用）
    handleStreamEvent({ type: "turn_start", turnId: "t-2", startedAt: Date.now() });
    handleStreamEvent({ type: "text_delta", messageId: "m2", delta: "新轮文本" });
    expect(messages.value).toHaveLength(2);
    expect(messages.value[0].blocks?.map((b) => (b as any).content)).toEqual(["被中止前已收文本"]);
    expect(messages.value[1].blocks?.map((b) => (b as any).content)).toEqual(["新轮文本"]);
  });

  it("error 终结轮次：复位引用，下一轮 delta 落新消息（跨轮不串写）", () => {
    const { isStreaming, messages, handleStreamEvent } = useAgentChat();
    handleStreamEvent({ type: "turn_start", turnId: "t-e1", startedAt: Date.now() });
    handleStreamEvent({ type: "text_delta", messageId: "m1", delta: "出错前文本" });
    handleStreamEvent({ type: "error", message: "boom" });
    expect(isStreaming.value).toBe(false);

    // 出错后新开一轮：不复用出错轮的消息引用
    handleStreamEvent({ type: "turn_start", turnId: "t-e2", startedAt: Date.now() });
    handleStreamEvent({ type: "text_delta", messageId: "m2", delta: "重试轮文本" });
    expect(messages.value).toHaveLength(2);
    expect(messages.value[0].blocks?.map((b) => (b as any).content)).toEqual(["出错前文本"]);
    expect(messages.value[1].blocks?.map((b) => (b as any).content)).toEqual(["重试轮文本"]);
  });

  it("suspensions.kind 归类：registry 声明 L2→form / L3→collab / 其余→approval", () => {
    const { suspensions, handleStreamEvent } = useAgentChat();
    // ui_form（内置 L2）→ form
    handleStreamEvent({ type: "suspended", actionId: "k1", toolName: "ui_form", args: {}, timeoutMs: 1000 });
    // ui_agent_plan（内置 L3）→ collab
    handleStreamEvent({ type: "suspended", actionId: "k2", toolName: "ui_agent_plan", args: {}, timeoutMs: 1000 });
    // bash_run（registry 无声明 = 审批闸工具）→ approval
    handleStreamEvent({ type: "suspended", actionId: "k3", toolName: "bash_run", args: {}, timeoutMs: 1000 });
    expect(suspensions.value.map((s) => s.kind)).toEqual(["form", "collab", "approval"]);
  });

  it("sendMessage 透传 resume 字段进 /api/chat 请求体（仅显式携带时）", async () => {
    const sseBody = (events: unknown[]) =>
      new ReadableStream<Uint8Array>({
        start(controller) {
          const enc = new TextEncoder();
          for (const e of events) controller.enqueue(enc.encode(`data: ${JSON.stringify(e)}\n\n`));
          controller.enqueue(enc.encode("data: [DONE]\n\n"));
          controller.close();
        },
      });
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      body: sseBody([{ type: "turn_end", stepCount: 1, durationMs: 1 }]),
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      const { sendMessage } = useAgentChat();
      await sendMessage("继续完成", {
        resumeFromCheckpointId: "cp-9",
        resumeSideEffectFreeTools: ["fs_read", "fs_list"],
      });
      expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toMatchObject({
        prompt: "继续完成",
        resumeFromCheckpointId: "cp-9",
        resumeSideEffectFreeTools: ["fs_read", "fs_list"],
      });

      // 不携带 resume → 请求体无该字段（undefined 不会被 JSON.stringify 序列化）
      const { sendMessage: send2 } = useAgentChat();
      await send2("普通轮", {});
      const body2 = JSON.parse(fetchMock.mock.calls[1][1].body as string);
      expect("resumeFromCheckpointId" in body2).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("turn_start.resumedCheckpointId → 续跑归因数据面（徽标数据源）", () => {
    const { resumedFromCheckpointId, isStreaming, handleStreamEvent } = useAgentChat();
    handleStreamEvent({
      type: "turn_start",
      turnId: "t-r1",
      startedAt: Date.now(),
      resumed: true,
      resumedCheckpointId: "cp-42",
    });
    expect(isStreaming.value).toBe(true);
    expect(resumedFromCheckpointId.value).toBe("cp-42");

    // 常规轮（无归因字段）→ null
    handleStreamEvent({ type: "turn_end", stepCount: 1, durationMs: 10 });
    handleStreamEvent({ type: "turn_start", turnId: "t-r2", startedAt: Date.now() });
    expect(resumedFromCheckpointId.value).toBeNull();
  });

  it("挂起物化为组件块（注册即渲染 B）：form 类 → componentName=toolName；提交/恢复走块管线", () => {
    const { messages, suspensions, handleStreamEvent } = useAgentChat();

    handleStreamEvent({
      type: "suspended",
      actionId: "act-block-1",
      toolName: "ui_form",
      args: { title: "部署参数", fields: [] },
      timeoutMs: 60000,
    });
    const block = messages.value[0].blocks?.find(
      (b) => b.kind === "component" && b.toolCallId === "act-block-1"
    ) as any;
    expect(block).toBeTruthy();
    expect(block.componentName).toBe("ui_form");        // registry 已声明 L2 → 查表挂载
    expect(block.status).toBe("executing");              // 挂起中 = 交互通道开
    expect(block.args.title).toBe("部署参数");
    expect(block.args.timeoutMs).toBe(60000);            // runtime 注入超时窗

    // resumed → 块终态翻转 + 数组双写同步
    handleStreamEvent({ type: "resumed", actionId: "act-block-1", payload: { envelope: { kind: "submit" } } });
    expect(block.status).toBe("done");
    expect(block.result).toEqual({ envelope: { kind: "submit" } });
    expect(suspensions.value[0].status).toBe("submitted");
  });

  it("审批闸挂起（registry 无声明）→ 物化为 ui_approval_card + args 增形；重放幂等", () => {
    const { messages, handleStreamEvent } = useAgentChat();
    const before = Date.now();
    handleStreamEvent({
      type: "suspended",
      actionId: "act-gate-1",
      toolName: "bash_run",
      args: { command: "kubectl apply" },
      timeoutMs: 60000,
    });

    const blocks = messages.value[0].blocks?.filter((b) => b.kind === "component") as any[];
    expect(blocks).toHaveLength(1);
    expect(blocks[0].componentName).toBe("ui_approval_card");
    // 策略表产物为结构化字段——标题/详情默认值由 VaApprovalCard 组件层派生（文案不出 runtime）
    expect(blocks[0].args.toolName).toBe("bash_run");
    expect(blocks[0].args.originalArgs).toEqual({ command: "kubectl apply" });
    expect(blocks[0].args.risk).toBe("high");
    expect(JSON.stringify(blocks[0].args)).not.toContain("申请权限");
    expect(blocks[0].args.expiresAt).toBeGreaterThanOrEqual(before + 60000 - 1000);

    // 重放（断线重连）幂等：不重复物化
    handleStreamEvent({
      type: "suspended",
      actionId: "act-gate-1",
      toolName: "bash_run",
      args: { command: "kubectl apply" },
      timeoutMs: 60000,
    });
    expect(messages.value[0].blocks?.filter((b) => b.kind === "component")).toHaveLength(1);
  });

  it("审批闸挂起转化同名过程块（actionId === toolCallId 关键事实）", () => {
    const { messages, suspensions, handleStreamEvent } = useAgentChat();
    // 模型发起工具调用（过程块先行创建）
    handleStreamEvent({
      type: "tool_call_start",
      messageId: "m1",
      toolCallId: "call_same",
      toolName: "ops_scale_replicas",
    });
    handleStreamEvent({
      type: "tool_call_executing",
      toolCallId: "call_same",
      toolName: "ops_scale_replicas",
      args: { serviceName: "order-service", targetReplicas: 5 },
    });
    // 挂起到达（actionId 与 toolCallId 同 id）→ 过程块就地转化为审批卡
    handleStreamEvent({
      type: "suspended",
      actionId: "call_same",
      toolName: "ops_scale_replicas",
      args: { serviceName: "order-service", targetReplicas: 5 },
      timeoutMs: 60000,
    });
    const blocks = messages.value[0].blocks?.filter((b) => b.kind === "component") as any[];
    expect(blocks).toHaveLength(1);                          // 不新增，转化
    expect(blocks[0].componentName).toBe("ui_approval_card");
    expect(blocks[0].args.toolName).toBe("ops_scale_replicas");
    expect(blocks[0].args.originalArgs).toEqual({ serviceName: "order-service", targetReplicas: 5 });
    expect(blocks[0].status).toBe("executing");
    expect(suspensions.value[0].status).toBe("pending");

    // 超时收口：resumed(timeout) 翻终态；其后到场的工具结果不覆盖
    handleStreamEvent({ type: "resumed", actionId: "call_same", payload: { reason: "timeout" } });
    handleStreamEvent({
      type: "tool_call_result",
      toolCallId: "call_same",
      toolName: "ops_scale_replicas",
      status: "error",
      data: "审批超时",
    });
    expect(blocks[0].status).toBe("done");
    expect(blocks[0].result).toEqual({ reason: "timeout" }); // 保持 resumed 载荷
    expect(suspensions.value[0].status).toBe("timeout");
  });

  it("clearMessages 清空挂起块屏蔽集合（消息换血后同 id 结果不再被吞）", () => {
    const { messages, handleStreamEvent, clearMessages } = useAgentChat();
    handleStreamEvent({
      type: "suspended",
      actionId: "act-shield",
      toolName: "bash_run",
      args: {},
      timeoutMs: 60000,
    });
    // 屏蔽生效：挂起块的后续 tool_call_result 被吞（不覆盖审批卡）
    handleStreamEvent({
      type: "tool_call_result",
      toolCallId: "act-shield",
      toolName: "bash_run",
      status: "done",
      data: "执行结果",
    });
    expect(messages.value[0].blocks?.filter((b) => b.kind === "component")).toHaveLength(1);

    // 消息换血（会话切换）：屏蔽集合随 clearMessages 清空，防跨会话残留
    clearMessages();
    handleStreamEvent({
      type: "tool_call_result",
      toolCallId: "act-shield",
      toolName: "bash_run",
      status: "done",
      data: "新会话同 id 结果",
    });
    // 无 start/executing 前置 → 走结果直建路径（证明屏蔽已解除）
    const created = messages.value[0]?.blocks?.find(
      (b) => b.kind === "component" && b.toolCallId === "act-shield"
    );
    expect(created).toBeTruthy();
    expect((created as any).result).toEqual("新会话同 id 结果");
  });

  it("审批闸挂起透传 riskLevel（事件声明优先；缺省保守回退 high）", () => {
    const { messages, handleStreamEvent } = useAgentChat();
    handleStreamEvent({
      type: "suspended",
      actionId: "act-risk-low",
      toolName: "fs_read",
      args: { path: "README.md" },
      timeoutMs: 60000,
      riskLevel: "low",
    });
    handleStreamEvent({
      type: "suspended",
      actionId: "act-risk-undef",
      toolName: "bash_run",
      args: { command: "kubectl apply" },
      timeoutMs: 60000,
    });
    const blocks = messages.value[0].blocks?.filter((b) => b.kind === "component") as any[];
    expect(blocks[0].args.risk).toBe("low"); // 事件透传工具声明级别
    expect(blocks[1].args.risk).toBe("high"); // 老 server 无字段 → 保守兜底
  });

  it("L3 协作挂起不物化块（计划卡已由组件流渲染，防双份）", () => {
    const { messages, suspensions, handleStreamEvent } = useAgentChat();
    handleStreamEvent({
      type: "suspended",
      actionId: "act-l3",
      toolName: "ui_agent_plan",
      args: {},
      timeoutMs: 60000,
    });
    // 不物化：全部消息中无任何组件块（messages 可能为空——无助手消息被创建）
    const componentBlocks = messages.value.flatMap((m) => m.blocks ?? []).filter((b) => b.kind === "component");
    expect(componentBlocks).toHaveLength(0);
    // 数组照常记录（程序化状态面）
    expect(suspensions.value).toHaveLength(1);
    expect(suspensions.value[0].kind).toBe("collab");
  });

  it("usage 事件进 lastUsage 并触发 onUsage", () => {
    const onUsage = vi.fn();
    const { lastUsage, handleStreamEvent } = useAgentChat({ onUsage });
    const usage = {
      type: "usage" as const,
      promptTokens: 320,
      completionTokens: 80,
      totalTokens: 400,
    };
    handleStreamEvent(usage);
    expect(lastUsage.value).toEqual(usage);
    expect(onUsage).toHaveBeenCalledWith(usage);
  });

  it("replays mock events sequentially", async () => {
    const { messages, isStreaming, playMockEvents } = useAgentChat();

    await playMockEvents([
      { type: "text_delta", messageId: "m1", delta: "Task starting..." },
      { type: "turn_end", stepCount: 1, durationMs: 100 },
    ], 5);

    expect(isStreaming.value).toBe(false);
    expect(messages.value[0].blocks?.[0].kind).toBe("text");
  });

  it("mock 序列缺终态事件时 isStreaming 不悬挂（回放结束强制复位）", async () => {
    const { isStreaming, playMockEvents } = useAgentChat();

    await playMockEvents([
      { type: "text_delta", messageId: "m1", delta: "只有增量、没有 turn_end" },
    ], 5);

    expect(isStreaming.value).toBe(false); // 审查修复回归锚点：原实现永久悬挂 true
  });
});

describe("Agent Runtime - VaAgentRenderer SSR & Fallback", () => {
  it("renders unknown component gracefully in fallback mode", async () => {
    const vnode = h(VaAgentRenderer, {
      toolCallId: "call-unknown",
      componentName: "unknown_custom_tool",
      status: "streaming",
      args: { foo: "bar" },
    });

    const html = await renderToString(vnode);
    expect(html).toContain("未知组件: unknown_custom_tool");
    expect(html).toContain("foo");
  });

  it("tolerates malformed args (null) and renders approval card fallback title", async () => {
    const vnode = h(VaAgentRenderer, {
      toolCallId: "call-null-args",
      componentName: "ui_approval_card",
      status: "executing",
      args: null,
    });

    const html = await renderToString(vnode);
    // args 为 null 时 propAdapter 兜底为默认标题，不抛错
    expect(html).toContain("审批申请");
  });

  it("tolerates dirty arg types from model output", async () => {
    const vnode = h(VaAgentRenderer, {
      toolCallId: "call-dirty-args",
      componentName: "ui_approval_card",
      status: "executing",
      args: { title: 42, risk: "critical", countdown: "soon" },
    });

    const html = await renderToString(vnode);
    // title 非字符串 → 兜底默认标题；risk 非法枚举 → 组件默认 medium
    expect(html).toContain("审批申请");
    expect(html).toContain("va-acd--medium");
  });

  it("renders registered ui_approval_card component correctly", async () => {
    const vnode = h(VaAgentRenderer, {
      toolCallId: "call-approve-1",
      componentName: "ui_approval_card",
      status: "executing",
      args: {
        title: "部署权限申请",
        risk: "medium",
      },
    });

    const html = await renderToString(vnode);
    expect(html).toContain("部署权限申请");
    expect(html).toContain("va-agent-renderer");
  });

  it("renders registered ui_metric_chart component correctly", async () => {
    const vnode = h(VaAgentRenderer, {
      toolCallId: "call-chart-1",
      componentName: "ui_metric_chart",
      status: "done",
      args: {
        title: "API P99 响应延迟",
        chartType: "bar",
        unit: "ms",
        series: [
          { label: "10:00", value: 45 },
          { label: "10:05", value: 120 },
        ],
      },
    });

    const html = await renderToString(vnode);
    expect(html).toContain("API P99 响应延迟");
    expect(html).toContain("va-metric-chart");
  });

  it("renders registered ui_agent_plan component correctly", async () => {
    const vnode = h(VaAgentRenderer, {
      toolCallId: "call-plan-1",
      componentName: "ui_agent_plan",
      status: "executing",
      args: {
        title: "全库扫描执行计划",
        steps: [
          { id: "p1", title: "初始化依赖图", status: "done" },
          { id: "p2", title: "执行死代码分析", status: "running" },
        ],
      },
    });

    const html = await renderToString(vnode);
    expect(html).toContain("全库扫描执行计划");
    expect(html).toContain("初始化依赖图");
  });
});

describe("ui_approval_card propAdapter（挂起块呈现增强）", () => {
  const entry = () => getAgentComponent("ui_approval_card")!;
  const baseCtx = (status: any, result?: unknown) => ({
    status,
    toolCallId: "act-x",
    result,
  });

  it("倒计时：expiresAt 墙钟换算优先于 timeoutMs；executing 外归零", () => {
    const before = Date.now();
    const props = entry().propAdapter?.({ timeoutMs: 60000, expiresAt: before + 60000 }, baseCtx("executing"))!;
    const c1 = (props as any).countdown;
    expect(c1).toBeGreaterThan(55);
    expect(c1).toBeLessThanOrEqual(60);
    const doneProps = entry().propAdapter?.({ timeoutMs: 60000 }, baseCtx("done"))!;
    expect((doneProps as any).countdown).toBe(0);
  });

  it("终态映射：resumed 载荷 / 乐观信封两族形状 → approved / denied / cancelled / pending", () => {
    // ① resumed 载荷形状（ActionResponse：顶层 approved / envelope.kind）
    const approved = entry().propAdapter?.({}, baseCtx("done", { approved: true })) as any;
    expect(approved.status).toBe("approved");
    const denied = entry().propAdapter?.({}, baseCtx("done", { approved: false, note: "太冒险" })) as any;
    expect(denied.status).toBe("denied");
    expect(denied.reason).toBe("太冒险");
    const cancelled = entry().propAdapter?.({}, baseCtx("done", { envelope: { kind: "cancel" } })) as any;
    expect(cancelled.status).toBe("cancelled");
    // ② submitAction 乐观信封形状（信封本体：{kind, values/reason}）——乐观窗口终态即时呈现
    const optimisticApproved = entry().propAdapter?.(
      {},
      baseCtx("done", { kind: "submit", values: { approved: true } }),
    ) as any;
    expect(optimisticApproved.status).toBe("approved");
    const optimisticDenied = entry().propAdapter?.(
      {},
      baseCtx("done", { kind: "submit", values: { approved: false, note: "manual" } }),
    ) as any;
    expect(optimisticDenied.status).toBe("denied");
    expect(optimisticDenied.reason).toBe("manual");
    const optimisticCancel = entry().propAdapter?.(
      {},
      baseCtx("done", { kind: "cancel", reason: "用户放弃" }),
    ) as any;
    expect(optimisticCancel.status).toBe("cancelled");
    const pending = entry().propAdapter?.({}, baseCtx("executing")) as any;
    expect(pending.status).toBe("pending");
  });
});

describe("Agent Runtime - postAgentAction 容错（res.ok 检查）", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("HTTP 2xx 时正常返回", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal("fetch", fetchMock);
    await expect(postAgentAction("http://x", "call-1", { approved: true })).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledWith(
      "http://x/api/action/call-1",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("HTTP 非 2xx 时抛错（不再静默吞掉失败）", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 500 }));
    await expect(postAgentAction("http://x", "call-1", {})).rejects.toThrow("HTTP 500");
  });

  it("网络异常时透传错误", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network down")));
    await expect(postAgentAction("http://x", "call-1", {})).rejects.toThrow("network down");
  });

  it("payload 为 null/undefined 时序列化为空对象", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal("fetch", fetchMock);
    await postAgentAction("http://x", "call-1", null);
    expect(fetchMock.mock.calls[0][1].body).toBe("{}");
  });
});

describe("Agent Runtime - submitAction 信封通道（TASK-090）", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // 注册一个声明了 resultSchema 的 L2 测试组件（本地校验触发前提）
  beforeAll(() => {
    registerAgentComponent("test_l2_probe", {
      component: CardSkeleton,
      interaction: {
        level: "L2",
        resultSchema: {
          type: "object",
          required: ["replicas"],
          properties: {
            replicas: { type: "number" },
            env: { type: "string", enum: ["staging", "prod"] },
          },
        },
      },
    });
  });

  const okFetch = () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ delivered: true }),
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  };

  /** 驱动组件块进入 executing 挂起态 */
  const driveToExecuting = (
    chat: ReturnType<typeof useAgentChat>,
    toolCallId: string,
    componentName: string,
  ) => {
    chat.handleStreamEvent({ type: "tool_call_start", messageId: "m1", toolCallId, toolName: componentName });
    chat.handleStreamEvent({ type: "tool_call_executing", toolCallId, toolName: componentName, args: {} });
  };

  const blockOf = (chat: ReturnType<typeof useAgentChat>, toolCallId: string) =>
    chat.messages.value[0].blocks?.find(
      (b) => b.kind === "component" && b.toolCallId === toolCallId,
    ) as any;

  it("信封原样 POST；乐观更新 status=done 且 result 记信封本身", async () => {
    const fetchMock = okFetch();
    const chat = useAgentChat();
    driveToExecuting(chat, "call-env-1", "ui_approval_card");

    const envelope: UIActionEnvelope = {
      kind: "submit",
      values: { approved: true },
      meta: { editedFields: [] },
    };
    await chat.submitAction("call-env-1", envelope);

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/action/call-env-1",
      expect.objectContaining({ method: "POST" }),
    );
    // L1 审批卡无 resultSchema：不附加 clientValidated，信封原样发出
    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toEqual(envelope);

    const block = blockOf(chat, "call-env-1");
    expect(block.status).toBe("done");
    expect(block.result).toEqual(envelope);
  });

  it("cancel 是一等公民：同样标 done，result 记 cancel 信封（UI 区分展示）", async () => {
    const fetchMock = okFetch();
    const chat = useAgentChat();
    driveToExecuting(chat, "call-env-2", "ui_approval_card");

    const envelope: UIActionEnvelope = { kind: "cancel", reason: "用户放弃本次操作" };
    await chat.submitAction("call-env-2", envelope);

    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toEqual(envelope);
    const block = blockOf(chat, "call-env-2");
    expect(block.status).toBe("done");
    expect(block.result).toEqual(envelope);
  });

  // ==========================================
  // actionTransport 注入（local-first 演示与无后端宿主的传输缝）
  // ==========================================
  it("actionTransport 注入：零 fetch，信封原样透传，乐观更新照常执行", async () => {
    const transport = vi.fn().mockResolvedValue({ delivered: true });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const chat = useAgentChat({ actionTransport: transport });
    driveToExecuting(chat, "call-transport-1", "ui_approval_card");

    const envelope: UIActionEnvelope = {
      kind: "submit",
      values: { approved: true },
    };
    await expect(chat.submitAction("call-transport-1", envelope)).resolves.toEqual({
      delivered: true,
    });
    // 传输层整体替换 fetch：信封已是最终出参，不再有序列化 HTTP 载荷
    expect(transport).toHaveBeenCalledWith("call-transport-1", envelope);
    expect(fetchMock).not.toHaveBeenCalled();
    // 乐观更新与 fetch 路径共享同一后置
    const block = blockOf(chat, "call-transport-1");
    expect(block.status).toBe("done");
    expect(block.result).toEqual(envelope);
  });

  it("actionTransport 抛错：不乐观更新（组件保持 executing），错误透传", async () => {
    const transport = vi.fn().mockRejectedValue(new Error("transport down"));
    const chat = useAgentChat({ actionTransport: transport });
    driveToExecuting(chat, "call-transport-2", "ui_approval_card");

    await expect(
      chat.submitAction("call-transport-2", { kind: "cancel" })
    ).rejects.toThrow("transport down");
    const block = blockOf(chat, "call-transport-2");
    expect(block.status).toBe("executing");
  });

  it("actionTransport 前置照旧：本地预校验失败时传输不被调用", async () => {
    const transport = vi.fn();
    const chat = useAgentChat({ actionTransport: transport });
    driveToExecuting(chat, "call-transport-3", "test_l2_probe");

    // test_l2_probe 的 resultSchema 要求 replicas（number）：缺失 → 本地校验失败
    await expect(
      chat.submitAction("call-transport-3", { kind: "submit", values: { replicas: "abc" } })
    ).rejects.toThrow();
    expect(transport).not.toHaveBeenCalled();
    const block = blockOf(chat, "call-transport-3");
    expect(block.status).toBe("executing");
  });

  it("本地校验失败：不发请求、不做乐观更新、抛 UIActionLocalValidationError（带 fieldErrors）", async () => {
    const fetchMock = okFetch();
    const chat = useAgentChat();
    driveToExecuting(chat, "call-l2-1", "test_l2_probe");

    const bad: UIActionEnvelope = {
      kind: "submit",
      values: { replicas: "three", env: "moon" }, // 类型错 + 枚举越界
    };
    const failure = await chat.submitAction("call-l2-1", bad).catch((e) => e);
    expect(failure).toBeInstanceOf(UIActionLocalValidationError);
    expect((failure as UIActionLocalValidationError).fieldErrors).toEqual({
      replicas: "应为数值",
      env: '取值不在可选范围内（"staging" / "prod"）',
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(blockOf(chat, "call-l2-1").status).toBe("executing"); // 不乐观更新
  });

  it("本地校验拦截必填缺失；补全后放行并标记 meta.clientValidated", async () => {
    const fetchMock = okFetch();
    const chat = useAgentChat();
    driveToExecuting(chat, "call-l2-2", "test_l2_probe");

    await expect(
      chat.submitAction("call-l2-2", { kind: "submit", values: {} }),
    ).rejects.toBeInstanceOf(UIActionLocalValidationError);
    expect(fetchMock).not.toHaveBeenCalled();

    await chat.submitAction("call-l2-2", {
      kind: "submit",
      values: { replicas: 3, env: "prod" },
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toEqual({
      kind: "submit",
      values: { replicas: 3, env: "prod" },
      meta: { clientValidated: true },
    });
  });

  it("HTTP 非 2xx 时抛错且不乐观更新", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 500 }));
    const chat = useAgentChat();
    driveToExecuting(chat, "call-env-3", "ui_approval_card");

    await expect(
      chat.submitAction("call-env-3", { kind: "submit", values: { approved: true } }),
    ).rejects.toThrow("status 500");
    expect(blockOf(chat, "call-env-3").status).toBe("executing");
  });
});

describe("Agent Runtime - deriveResultSchema 派生钩子与 422 重填闭环（TASK-092）", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  beforeAll(() => {
    // 模拟 ui_form 的「resultSchema 由 args 派生」形态（与真实 ui_form 注册条目同构）
    registerAgentComponent("test_derived_l2", {
      component: CardSkeleton,
      interaction: {
        level: "L2",
        deriveResultSchema: (args: Record<string, unknown>) => ({
          type: "object",
          required: Array.isArray(args.requiredKeys) ? (args.requiredKeys as string[]) : [],
          properties: { replicas: { type: "number" } },
        }),
      },
    });
  });

  const driveToExecuting = (
    chat: ReturnType<typeof useAgentChat>,
    toolCallId: string,
    componentName: string,
    args: Record<string, unknown> = {},
  ) => {
    chat.handleStreamEvent({ type: "tool_call_start", messageId: "m1", toolCallId, toolName: componentName });
    chat.handleStreamEvent({ type: "tool_call_executing", toolCallId, toolName: componentName, args });
  };

  it("deriveResultSchema 按挂起 args 派生：本地校验用派生 Schema（required 来自 args）", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ delivered: true }),
    });
    vi.stubGlobal("fetch", fetchMock);
    const chat = useAgentChat();
    // args 声明 replicas 必填 → 缺失即本地拦截
    driveToExecuting(chat, "call-d1", "test_derived_l2", { requiredKeys: ["replicas"] });

    const failure = await chat
      .submitAction("call-d1", { kind: "submit", values: {} })
      .catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(UIActionLocalValidationError);
    expect(fetchMock).not.toHaveBeenCalled();

    // 同一组件、不同 args 派生出不同 required → 同 values 现在放行（派生随 args 走）
    driveToExecuting(chat, "call-d2", "test_derived_l2", { requiredKeys: [] });
    await chat.submitAction("call-d2", { kind: "submit", values: {} });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("server 422 携带 fieldErrors：就地回显到 formFieldErrors、不乐观更新、错误可再修正重提", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: false,
      status: 422,
      json: async () => ({
        success: false,
        code: "ENVELOPE_VALUES_INVALID",
        fieldErrors: { replicas: "当前环境最大支持 2 个" },
      }),
    }));
    const chat = useAgentChat();
    driveToExecuting(chat, "call-d3", "test_derived_l2", { requiredKeys: [] });

    const failure = await chat
      .submitAction("call-d3", { kind: "submit", values: { replicas: 3 } })
      .catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(UIActionLocalValidationError);
    const block = chat.messages.value[0].blocks?.find(
      (b) => b.kind === "component" && b.toolCallId === "call-d3",
    ) as { status?: string };
    expect(block.status).toBe("executing"); // 不乐观更新：卡片保持可重填
  });

  it("同键异体 422（无 fieldErrors）：维持通用失败语义，不进重填通道", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: false,
      status: 422,
      json: async () => ({ code: "ACTION_PAYLOAD_MISMATCH" }),
    }));
    const chat = useAgentChat();
    driveToExecuting(chat, "call-d4", "ui_approval_card");

    await expect(
      chat.submitAction("call-d4", { kind: "submit", values: { approved: true } }),
    ).rejects.toThrow("status 422");
  });
});

describe("Agent Runtime - patch 信封不乐观更新（评审 C-1 回归）", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const driveToExecuting = (
    chat: ReturnType<typeof useAgentChat>,
    toolCallId: string,
    componentName: string,
  ) => {
    chat.handleStreamEvent({ type: "tool_call_start", messageId: "m1", toolCallId, toolName: componentName });
    chat.handleStreamEvent({ type: "tool_call_executing", toolCallId, toolName: componentName, args: {} });
  };

  const blockOf = (chat: ReturnType<typeof useAgentChat>, toolCallId: string) =>
    chat.messages.value[0].blocks?.find(
      (b) => b.kind === "component" && b.toolCallId === toolCallId,
    ) as { status?: string; result?: unknown };

  it("patch：请求发出但 block 保持 executing、result 不被污染（patch 不终结挂起）", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ success: true, accepted: true, patchKeys: ["steps"] }),
    }));
    const chat = useAgentChat();
    driveToExecuting(chat, "call-patch-1", "ui_approval_card");

    await chat.submitAction("call-patch-1", { kind: "patch", values: { steps: [] } } as UIActionEnvelope);

    const block = blockOf(chat, "call-patch-1");
    expect(block.status).toBe("executing"); // 修复前：被误标 done → L3 协作出口消失死锁
    expect(block.result).toBeUndefined();
  });

  it("对照：submit / cancel 仍乐观更新为 done", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ success: true }),
    }));
    const chat = useAgentChat();
    driveToExecuting(chat, "call-sub-1", "ui_approval_card");
    await chat.submitAction("call-sub-1", { kind: "submit", values: { approved: true } });
    expect(blockOf(chat, "call-sub-1").status).toBe("done");

    driveToExecuting(chat, "call-sub-2", "ui_approval_card");
    await chat.submitAction("call-sub-2", { kind: "cancel" });
    expect(blockOf(chat, "call-sub-2").status).toBe("done");
  });
});

/**
 * v0.14 评审修复：会话切换隔离（C2）/ 屏蔽守卫（R4-1）/ 跨消息定位（R4-2）/ 在途去重（R4-4）。
 */
describe("Agent Runtime - 会话切换与不变量（v0.14 评审修复）", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** fetch 桩：不返回响应，仅在 abort 时以 AbortError 拒绝（模拟长挂起/长流） */
  function abortableFetch() {
    return vi.fn(
      (_url: string, init?: { signal?: AbortSignal }) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            const err = new Error("aborted");
            err.name = "AbortError";
            reject(err);
          });
        })
    );
  }

  it("C2：clearMessages 终止在途轮——不写 error、不残留消息、新轮立即可发", async () => {
    vi.stubGlobal("fetch", abortableFetch());
    const chat = useAgentChat();

    const inflight = chat.sendMessage("旧会话的问题");
    expect(chat.isStreaming.value).toBe(true);
    expect(chat.messages.value).toHaveLength(1); // 用户消息已入列

    chat.clearMessages();
    expect(chat.isStreaming.value).toBe(false);
    expect(chat.messages.value).toHaveLength(0);

    await inflight; // 中止属正常收尾：不抛错
    expect(chat.error.value).toBeNull();
    expect(chat.messages.value).toHaveLength(0);

    // 旧流作废后，新会话首轮不再被 isStreaming 静默拒绝
    void chat.sendMessage("新会话的问题");
    expect(chat.messages.value).toHaveLength(1);
    chat.abort();
  });

  it("C2：playMockEvents 回放中换会话——后续脚本事件不落到新会话", async () => {
    const chat = useAgentChat();
    const replay = chat.playMockEvents(
      [
        { type: "text_delta", messageId: "m1", delta: "第一段" },
        { type: "text_delta", messageId: "m1", delta: "第二段" },
      ],
      5
    );
    chat.clearMessages();
    await replay;
    expect(chat.messages.value).toHaveLength(0);
    expect(chat.isStreaming.value).toBe(false);
  });

  it("R4-1：resumed 后的 tool_call_executing 不得把挂起块翻回 executing", () => {
    const chat = useAgentChat();
    const id = "call-guard-1";
    chat.handleStreamEvent({ type: "tool_call_start", messageId: "m1", toolCallId: id, toolName: "bash_run" });
    chat.handleStreamEvent({ type: "tool_call_executing", toolCallId: id, toolName: "bash_run", args: {} });
    chat.handleStreamEvent({
      type: "suspended",
      actionId: id,
      toolName: "bash_run",
      args: {},
      timeoutMs: 60000,
    });
    chat.handleStreamEvent({ type: "resumed", actionId: id, payload: { approved: true } });

    // 重连补发 / 重放：同 id 的 executing 不得覆盖审批卡终态
    chat.handleStreamEvent({ type: "tool_call_executing", toolCallId: id, toolName: "bash_run", args: {} });

    const block = chat.messages.value[0].blocks?.find(
      (b) => b.kind === "component" && b.toolCallId === id
    ) as any;
    expect(block.status).toBe("done");
    expect(block.componentName).toBe("ui_approval_card");
  });

  it("R4-2：resumed / submitAction 在轮切换后仍命中前一轮消息里的挂起块", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ success: true }) })
    );
    const chat = useAgentChat();
    const id = "call-cross-1";
    chat.handleStreamEvent({ type: "tool_call_start", messageId: "m1", toolCallId: id, toolName: "bash_run" });
    chat.handleStreamEvent({ type: "tool_call_executing", toolCallId: id, toolName: "bash_run", args: {} });
    chat.handleStreamEvent({
      type: "suspended",
      actionId: id,
      toolName: "bash_run",
      args: {},
      timeoutMs: 60000,
    });

    // 轮终结 + 新轮开始：currentAssistantMsg 已切走（挂起块留在上一轮消息）
    chat.handleStreamEvent({ type: "turn_end", stepCount: 1, durationMs: 10 });
    chat.handleStreamEvent({ type: "turn_start", turnId: "t2", startedAt: Date.now() });
    expect(chat.messages.value.length).toBeGreaterThanOrEqual(2);

    // 跨消息提交：全局倒序定位必须命中旧消息里的块（否则 L3/审批跨轮即死锁）
    await chat.submitAction(id, { kind: "submit", values: { approved: true } } as UIActionEnvelope);

    const findBlock = () =>
      chat.messages.value
        .flatMap((m) => m.blocks ?? [])
        .find((b) => b.kind === "component" && b.toolCallId === id) as any;
    expect(findBlock().status).toBe("done");
    expect(findBlock().result).toMatchObject({ kind: "submit" });

    // resumed 同样按全局定位翻终态（载荷覆盖乐观值）
    chat.handleStreamEvent({ type: "resumed", actionId: id, payload: { approved: true, note: "放行" } });
    expect(findBlock().result).toMatchObject({ note: "放行" });
  });

  it("R4-4：同一挂起的在途提交未返回前，二次提交被拒绝（防双击重复信封）", async () => {
    let release!: (value: unknown) => void;
    const pending = new Promise((resolve) => {
      release = resolve;
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(() => pending.then(() => ({ ok: true, status: 200, json: async () => ({ ok: true }) })))
    );

    const chat = useAgentChat();
    const id = "call-inflight-1";
    chat.handleStreamEvent({ type: "tool_call_start", messageId: "m1", toolCallId: id, toolName: "ui_approval_card" });
    chat.handleStreamEvent({ type: "tool_call_executing", toolCallId: id, toolName: "ui_approval_card", args: {} });

    const first = chat.submitAction(id, { kind: "submit", values: { approved: true } } as UIActionEnvelope);
    await expect(
      chat.submitAction(id, { kind: "cancel" } as UIActionEnvelope)
    ).rejects.toThrow("上一交互仍在提交中");

    release(null);
    await first;
  });
});
