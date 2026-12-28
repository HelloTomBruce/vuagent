import { describe, expect, it } from "vitest";
import { identityCopy } from "../src/locale.js";
import { applyStreamEvent, applyUiComponentResult, recordSeq, type ReducerSink } from "../src/stream/reducer";
import type { TurnView, PlanStep, ActionCard } from "../src/types";

// 0.9.0 W3：L2 分发依赖 registry 注册态（ui_option_picker/wizard/data_table）

function makeTurn(): TurnView {
  return { id: "t1", role: "assistant", content: "", thought: "", cards: [], timestamp: 0 };
}

function makeSink() {
  const calls: Array<{ steps: PlanStep[]; sessionId?: string }> = [];
  const sink: ReducerSink = {
    setPlanSteps: (steps, sessionId) => calls.push({ steps, sessionId }),
  };
  return { calls, sink };
}

describe("applyStreamEvent", () => {
  it("text_delta 逐段追加正文", () => {
    const turn = makeTurn();
    const { sink } = makeSink();
    applyStreamEvent(turn, { type: "text_delta", delta: "你", messageId: "m1" }, { isActiveSession: true }, sink);
    applyStreamEvent(turn, { type: "text_delta", delta: "好", messageId: "m1" }, { isActiveSession: true }, sink);
    expect(turn.content).toBe("你好");
  });

  // TASK-054 控制消息规范化
  it("turn_start 控制事件置 isStreaming（loading 锚点）", () => {
    const turn = makeTurn();
    turn.isStreaming = false;
    applyStreamEvent(turn, { type: "turn_start", turnId: "turn-1", startedAt: 1 }, { isActiveSession: true }, makeSink().sink);
    expect(turn.isStreaming).toBe(true);
    expect(turn.content).toBe(""); // 控制事件不产正文
  });

  it("aborted 控制事件记录成因并结束流（不再注入斜体假正文）", () => {
    const turn = makeTurn();
    turn.isStreaming = true;
    turn.content = "部分输出";
    applyStreamEvent(turn, { type: "aborted", turnId: "turn-1", reason: "user" }, { isActiveSession: true }, makeSink().sink);
    expect(turn.abortedReason).toBe("user");
    expect(turn.isStreaming).toBe(false);
    expect(turn.content).toBe("部分输出"); // 正文未被污染
  });

  it("aborted 全成因可被记录（timeout/preempt/process_restart）", () => {
    for (const reason of ["timeout", "preempt", "process_restart"] as const) {
      const turn = makeTurn();
      applyStreamEvent(turn, { type: "aborted", reason }, { isActiveSession: true }, makeSink().sink);
      expect(turn.abortedReason).toBe(reason);
    }
  });

  it("seq 广播序号记录到 turn.lastSeq（R7：入口统一记录，usage/traj 不绕过）", () => {
    const turn = makeTurn();
    recordSeq(turn, { type: "text_delta", delta: "a", messageId: "m1", seq: 3 } as never);
    expect(turn.lastSeq).toBe(3);
    // usage/traj 拦截分支同口径
    recordSeq(turn, { type: "usage", promptTokens: 1, completionTokens: 1, totalTokens: 2, seq: 7 } as never);
    expect(turn.lastSeq).toBe(7);
    recordSeq(turn, {
      type: "traj",
      event: { id: "e", at: 1, lane: "tool", role: "tool", title: "t", turn: 1 },
      seq: 9,
    } as never);
    expect(turn.lastSeq).toBe(9);
  });

  it("thought_delta 追加思考流", () => {
    const turn = makeTurn();
    applyStreamEvent(turn, { type: "thought_delta", delta: "拆解" }, { isActiveSession: true }, makeSink().sink);
    expect(turn.thought).toBe("拆解");
  });

  it("error 事件在已有正文时换行追加", () => {
    const turn = makeTurn();
    turn.content = "前文";
    applyStreamEvent(turn, { type: "error", message: "boom" }, { isActiveSession: true }, makeSink().sink);
    expect(turn.content).toContain("前文");
    expect(turn.content).toContain("boom");
  });

  it("ui_agent_plan 写归属会话桶（后台会话也上抛，sessionId 透传）", () => {
    const turn = makeTurn();
    const active = makeSink();
    applyStreamEvent(
      turn,
      { type: "ui_agent_plan", title: "p", steps: [{ id: "s1", title: "a", status: "pending" }] },
      { isActiveSession: true, sessionId: "sess-a" },
      active.sink
    );
    expect(active.calls).toEqual([
      { steps: [{ id: "s1", title: "a", status: "pending" }], sessionId: "sess-a" },
    ]);

    // 后台会话的计划写自己的桶（面板只读激活桶，隔离由分桶保证）——
    // 切回时桶里即最新计划，不依赖「切回后等下次更新才重现」
    const idle = makeSink();
    applyStreamEvent(
      turn,
      { type: "ui_agent_plan", title: "p", steps: [{ id: "s2", title: "b", status: "pending" }] },
      { isActiveSession: false, sessionId: "sess-bg" },
      idle.sink
    );
    expect(idle.calls).toEqual([
      { steps: [{ id: "s2", title: "b", status: "pending" }], sessionId: "sess-bg" },
    ]);
  });

  // 会话分桶：工具结果与事件路径同语义——写归属会话桶（面板只读激活桶）
  it("ui_agent_plan 工具结果路径：写归属会话桶（sessionId 透传）", () => {
    const turn = makeTurn();
    const idle = makeSink();
    applyUiComponentResult(
      turn,
      { component: "ui_agent_plan", props: { steps: [{ id: "s1", title: "a", status: "pending" }] } },
      "call-idle",
      idle.sink,
      undefined,
      { isActiveSession: false, sessionId: "sess-bg" }
    );
    expect(idle.calls).toEqual([
      { steps: [{ id: "s1", title: "a", status: "pending" }], sessionId: "sess-bg" },
    ]);

    const active = makeSink();
    applyUiComponentResult(
      turn,
      { component: "ui_agent_plan", props: { steps: [{ id: "s2", title: "b", status: "running" }] } },
      "call-active",
      active.sink,
      undefined,
      { isActiveSession: true, sessionId: "sess-active" }
    );
    expect(active.calls).toEqual([
      { steps: [{ id: "s2", title: "b", status: "running" }], sessionId: "sess-active" },
    ]);
    // 卡片治理不变：调用链卡仍被移除（计划走专属通道）
    expect(turn.cards?.some((c) => c.id === "call-call-active")).toBe(false);
  });

  it("suspended 生成审批卡片并按 actionId 去重", () => {
    const turn = makeTurn();
    const { sink } = makeSink();
    const ev = {
      type: "suspended",
      actionId: "act-1",
      toolName: "write_file",
      args: { path: "a.ts" },
      timeoutMs: 60000,
    } as const;
    applyStreamEvent(turn, ev, { isActiveSession: true }, sink);
    applyStreamEvent(turn, ev, { isActiveSession: true }, sink);
    expect(turn.cards).toHaveLength(1);
    expect(turn.cards![0].type).toBe("approval");
    expect(turn.cards![0].data.status).toBe("pending");
    expect(turn.cards![0].data.expiresInSec).toBe(60);
  });

  it("0.9.0 W3：registry 声明 L2 的挂起走表单卡（ui_option_picker 不再硬编码 ui_form）", () => {
    const turn = makeTurn();
    const { sink } = makeSink();
    applyStreamEvent(
      turn,
      {
        type: "suspended",
        actionId: "act-l2",
        toolName: "ui_option_picker",
        args: { title: "选择", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }] },
        timeoutMs: 60000,
      },
      { isActiveSession: true },
      sink,
      identityCopy,
      { interactionLevelOf: (t) => (t === "ui_option_picker" ? "L2" : undefined) } // 适配：registry 查表 → 注入（设计 §4.1）
    );
    expect(turn.cards).toHaveLength(1);
    expect(turn.cards![0].type).toBe("form"); // 非 approval
    expect(turn.cards![0].data.toolName).toBe("ui_option_picker");
  });

  it("resumed 以 note/reason 更新审批卡片决策状态", () => {
    const turn = makeTurn();
    const { sink } = makeSink();
    applyStreamEvent(
      turn,
      { type: "suspended", actionId: "act-1", toolName: "x", args: {}, timeoutMs: 60000 },
      { isActiveSession: true },
      sink
    );
    applyStreamEvent(
      turn,
      { type: "resumed", actionId: "act-1", payload: { approved: true, note: "没问题" } },
      { isActiveSession: true },
      sink
    );
    expect(turn.cards![0].data.status).toBe("approved");
    expect(turn.cards![0].data.reason).toBe("没问题");
  });

  // L3 协作挂起（ui_agent_plan collaborative:true）：registry 声明 L3 ——
  // 不得误渲染成高风险审批卡（评审缺口：旧判定只认 L2）
  it("L3 协作挂起走表单卡（interactionLevel=L3）而非审批卡", () => {
    const turn = makeTurn();
    const { sink } = makeSink();
    applyStreamEvent(
      turn,
      {
        type: "suspended",
        actionId: "act-l3",
        toolName: "ui_agent_plan",
        args: { title: "计划", collaborative: true, steps: [{ id: "s1", title: "a", status: "pending" }] },
        timeoutMs: 60000,
      },
      { isActiveSession: true },
      sink,
      identityCopy,
      { interactionLevelOf: (t) => (t === "ui_option_picker" ? "L2" : t === "ui_agent_plan" ? "L3" : undefined) } // 适配：registry 查表 → 注入（设计 §4.1）
    );
    expect(turn.cards).toHaveLength(1);
    expect(turn.cards![0].type).toBe("form"); // 非 approval
    expect(turn.cards![0].data.toolName).toBe("ui_agent_plan");
    expect(turn.cards![0].data.interactionLevel).toBe("L3");
    expect(turn.cards![0].data.status).toBe("pending");
  });

  // resumed 表单卡终态收敛矩阵：timeout → timeout；cancel/aborted → cancelled；
  // submit（含审批语义之外的普通提交）→ done。旧实现把 cancel 无差别收敛为 done。
  it.each([
    [{ reason: "timeout", note: "超时" }, "timeout"],
    [{ envelope: { kind: "cancel" }, note: "不需要了" }, "cancelled"],
    [{ reason: "aborted" }, "cancelled"],
    [{ envelope: { kind: "submit", values: {} } }, "done"],
    [{ approved: true }, "done"],
  ])("resumed 表单卡按收口原因收敛：%j → %s", (payload, expected) => {
    const turn = makeTurn();
    const { sink } = makeSink();
    applyStreamEvent(
      turn,
      {
        type: "suspended",
        actionId: "act-form",
        toolName: "ui_option_picker",
        args: { options: [{ id: "a", label: "A" }] },
        timeoutMs: 60000,
      },
      { isActiveSession: true },
      sink,
      identityCopy,
      { interactionLevelOf: (t) => (t === "ui_option_picker" ? "L2" : t === "ui_agent_plan" ? "L3" : undefined) } // 适配：registry 查表 → 注入（设计 §4.1）
    );
    applyStreamEvent(
      turn,
      { type: "resumed", actionId: "act-form", payload: payload as never },
      { isActiveSession: true },
      sink
    );
    expect(turn.cards![0].type).toBe("form");
    expect(turn.cards![0].data.status).toBe(expected);
  });

  it("事件源 ui_code_diff / ui_terminal_log / ui_metric_chart 生成对应卡片", () => {
    const turn = makeTurn();
    const { sink } = makeSink();
    applyStreamEvent(
      turn,
      { type: "ui_code_diff", file: "a.ts", oldCode: "1", newCode: "2" },
      { isActiveSession: true },
      sink
    );
    applyStreamEvent(
      turn,
      { type: "ui_terminal_log", title: "t", lines: [{ text: "$ ls", kind: "cmd" }] },
      { isActiveSession: true },
      sink
    );
    applyStreamEvent(
      turn,
      { type: "ui_metric_chart", title: "m", points: [{ time: "10:00", value: 3 }] },
      { isActiveSession: true },
      sink
    );
    expect(turn.cards!.map((c) => c.type)).toEqual(["diff", "terminal", "metric"]);
    // 事件源 metric 卡片：points 映射为 series
    expect(turn.cards![2].data.series[0]).toEqual({ label: "10:00", value: 3 });
  });

  it("tool_call_result：普通工具无投影卡；bash_run 经共享投影器产出 ui_terminal_log", () => {
    const turn = makeTurn();
    const { sink } = makeSink();
    applyStreamEvent(
      turn,
      { type: "tool_call_result", toolName: "read_file", toolCallId: "c1", status: "done", data: { rendered: false } },
      { isActiveSession: true },
      sink
    );
    expect(turn.cards).toHaveLength(0);
    applyStreamEvent(
      turn,
      { type: "tool_call_result", toolName: "bash_run", toolCallId: "c2", status: "done", data: { stdout: "ok", stderr: "", exitCode: 0 } },
      { isActiveSession: true },
      sink
    );
    expect(turn.cards).toHaveLength(1);
    expect(turn.cards![0]).toMatchObject({ type: "ui", id: "ui-c2", data: { component: "ui_terminal_log" } });
    expect(turn.cards![0].data.props).toMatchObject({ stdout: "ok", status: "done", enforcement: "direct" });
  });

  it("bash_run 投影载荷透传执行环境级别，失败时保留调用链卡", () => {
    const turn = makeTurn();
    const { sink } = makeSink();
    applyStreamEvent(
      turn,
      { type: "tool_call_start", messageId: "m", toolCallId: "c1", toolName: "bash_run" },
      { isActiveSession: true },
      sink
    );
    applyStreamEvent(
      turn,
      { type: "tool_call_result", toolName: "bash_run", toolCallId: "c1", status: "done", data: { stdout: "ok", stderr: "", exitCode: 0 }, enforcement: "seatbelt" },
      { isActiveSession: true },
      sink
    );
    expect(turn.cards!.find((c) => c.id === "call-c1")).toBeUndefined();
    expect(turn.cards!.find((c) => c.id === "ui-c1")?.data.props).toMatchObject({ status: "done", enforcement: "seatbelt" });

    // 失败命令：保留 call 调用链卡 + ui_terminal_log 错误卡
    applyStreamEvent(
      turn,
      { type: "tool_call_start", messageId: "m", toolCallId: "c2", toolName: "bash_run" },
      { isActiveSession: true },
      sink
    );
    applyStreamEvent(
      turn,
      { type: "tool_call_result", toolName: "bash_run", toolCallId: "c2", status: "done", data: { stdout: "", stderr: "boom", exitCode: 1 } },
      { isActiveSession: true },
      sink
    );
    expect(turn.cards!.some((c) => c.id === "call-c2")).toBe(true);
    expect(turn.cards!.find((c) => c.id === "ui-c2")?.data.props.status).toBe("error");
  });

  it("分段思考交错：首段进顶部 thought，工具调用后的思考按边界封段插入 blocks（展示交错）", () => {
    const turn = makeTurn();
    const { sink } = makeSink();
    // 思考₁（开场段：尚无工具卡 → turn.thought）
    applyStreamEvent(turn, { type: "thought_delta", delta: "先看配置 " }, { isActiveSession: true }, sink);
    // 工具₁
    applyStreamEvent(turn, { type: "tool_call_start", messageId: "m", toolCallId: "c1", toolName: "bash_run" }, { isActiveSession: true }, sink);
    // 思考₂（工具已出现 → blocks 分段）
    applyStreamEvent(turn, { type: "thought_delta", delta: "结果说明需要 " }, { isActiveSession: true }, sink);
    applyStreamEvent(turn, { type: "thought_delta", delta: "重试" }, { isActiveSession: true }, sink);
    // 工具₂ + 正文
    applyStreamEvent(turn, { type: "tool_call_start", messageId: "m", toolCallId: "c2", toolName: "fs_edit" }, { isActiveSession: true }, sink);
    applyStreamEvent(turn, { type: "text_delta", messageId: "m", delta: "完成" }, { isActiveSession: true }, sink);

    // 首段思考仍由顶部思考框承载
    expect(turn.thought).toBe("先看配置 ");
    // blocks 时序：card₁ → 思考₂段（同段 delta 原地合并）→ card₂ → text
    expect(turn.blocks).toEqual([
      { kind: "card", cardId: "call-c1" },
      { kind: "thought", content: "结果说明需要 重试" },
      { kind: "card", cardId: "call-c2" },
      { kind: "text", content: "完成" },
    ]);
  });

  it("引擎投影卡不受 HITL 挂起回声抑制：审批卡在场时 bash_run 输出仍落卡（评审 Required 回归）", () => {    const turn = makeTurn();
    const { sink } = makeSink();
    // bash_run 必过审批：挂起先落审批卡（actionId = toolCallId）
    applyStreamEvent(
      turn,
      { type: "suspended", actionId: "c1", toolName: "bash_run", args: { command: "echo hi" }, timeoutMs: 60000 },
      { isActiveSession: true },
      sink
    );
    // 用户批准后恢复，工具真实执行并返回结果
    applyStreamEvent(
      turn,
      { type: "resumed", actionId: "c1", payload: { approved: true } },
      { isActiveSession: true },
      sink
    );
    applyStreamEvent(
      turn,
      { type: "tool_call_start", messageId: "m", toolCallId: "c1", toolName: "bash_run" },
      { isActiveSession: true },
      sink
    );
    applyStreamEvent(
      turn,
      { type: "tool_call_result", toolName: "bash_run", toolCallId: "c1", status: "done", data: { stdout: "approved output", stderr: "", exitCode: 0 } },
      { isActiveSession: true },
      sink
    );

    // 审批卡在场也不能吞掉命令输出卡（否则刷新前看不到任何执行结果）
    expect(turn.cards!.find((c) => c.id === "ui-c1")).toBeDefined();
    expect(turn.cards!.find((c) => c.id === "ui-c1")?.data.component).toBe("ui_terminal_log");
  });

  it("HITL 驳回信封（approved:false）不投影终端卡（评审 Required 回归）", () => {
    const turn = makeTurn();
    const { sink } = makeSink();
    applyStreamEvent(
      turn,
      { type: "tool_call_start", messageId: "m", toolCallId: "c1", toolName: "bash_run" },
      { isActiveSession: true },
      sink
    );
    applyStreamEvent(
      turn,
      { type: "tool_call_result", toolName: "bash_run", toolCallId: "c1", status: "done", data: { approved: false, reason: "timeout" } },
      { isActiveSession: true },
      sink
    );
    expect(turn.cards!.some((c) => c.type === "ui" && c.data?.component === "ui_terminal_log")).toBe(false);
  });
});

describe("工具调用链生命周期（TASK-004 渐进渲染）", () => {
  const start = {
    type: "tool_call_start",
    messageId: "m",
    toolCallId: "c1",
    toolName: "read_file",
  } as const;

  it("start 创建 toolcall 卡片，args_delta 实时回填半截参数", () => {
    const turn = makeTurn();
    const { sink } = makeSink();
    applyStreamEvent(turn, start, { isActiveSession: true }, sink);
    expect(turn.cards).toHaveLength(1);
    expect(turn.cards![0].type).toBe("toolcall");
    expect(turn.cards![0].data.status).toBe("streaming");

    applyStreamEvent(
      turn,
      { type: "tool_call_args_delta", toolCallId: "c1", partialArgs: { path: "src/a" } },
      { isActiveSession: true },
      sink
    );
    expect(turn.cards![0].data.args).toEqual({ path: "src/a" });
  });

  it("executing 收敛完整参数，result 收敛状态/结果/耗时", () => {
    const turn = makeTurn();
    const { sink } = makeSink();
    applyStreamEvent(turn, start, { isActiveSession: true }, sink);
    applyStreamEvent(
      turn,
      { type: "tool_call_executing", toolCallId: "c1", toolName: "read_file", args: { path: "src/a.ts" } },
      { isActiveSession: true },
      sink
    );
    expect(turn.cards![0].data.status).toBe("executing");

    applyStreamEvent(
      turn,
      { type: "tool_call_result", toolCallId: "c1", toolName: "read_file", status: "done", data: "file content" },
      { isActiveSession: true },
      sink
    );
    expect(turn.cards![0].data.status).toBe("done");
    expect(turn.cards![0].data.result).toBe("file content");
    expect(typeof turn.cards![0].data.duration).toBe("number");
  });

  it("UI 工具出业务卡后调用链卡被抑制（决策 A：一事一卡）", () => {
    const turn = makeTurn();
    const { sink } = makeSink();
    applyStreamEvent(turn, start, { isActiveSession: true }, sink);
    applyStreamEvent(
      turn,
      {
        type: "tool_call_result",
        toolCallId: "c1",
        toolName: "ui_code_diff",
        status: "done",
        data: { rendered: true, component: "ui_code_diff", props: { fileName: "a.ts", oldText: "1", newText: "2" } },
      },
      { isActiveSession: true },
      sink
    );
    // 成功态只留业务卡（统一 type: "ui"）：技术向回执卡已移除
    expect(turn.cards).toHaveLength(1);
    expect(turn.cards![0].type).toBe("ui");
  });

  it("start 事件重放去重（断线重连场景）", () => {
    const turn = makeTurn();
    const { sink } = makeSink();
    applyStreamEvent(turn, start, { isActiveSession: true }, sink);
    applyStreamEvent(turn, start, { isActiveSession: true }, sink);
    expect(turn.cards).toHaveLength(1);
  });
});

describe("applyUiComponentResult — UI 工具结果 → 卡片分发", () => {
  it("ui_code_diff 工具结果统一落 ui 卡片（fileName/oldText/newText/layout）", () => {
    const turn = makeTurn();
    applyUiComponentResult(
      turn,
      {
        rendered: true,
        component: "ui_code_diff",
        props: { fileName: "src/auth.ts", oldText: "old", newText: "new", layout: "side" },
      },
      "call-1",
      makeSink().sink
    );
    expect(turn.cards).toHaveLength(1);
    const card = turn.cards![0];
    expect(card.type).toBe("ui");
    expect(card.id).toBe("ui-call-1");
    expect(card.data).toMatchObject({
      component: "ui_code_diff",
      props: { fileName: "src/auth.ts", oldText: "old", newText: "new", layout: "side" },
    });
  });

  it("ui_metric_chart 工具结果统一落 ui 卡片", () => {
    const turn = makeTurn();
    applyUiComponentResult(
      turn,
      { rendered: true, component: "ui_metric_chart", props: { title: "QPS", series: [{ label: "a", value: 1 }] } },
      "call-2",
      makeSink().sink
    );
    expect(turn.cards![0]).toMatchObject({ type: "ui", id: "ui-call-2", data: { component: "ui_metric_chart" } });
  });

  it("ui_agent_plan 工具结果同步 planSteps 并移除调用链卡（更新纪律下不堆积，评审 Required 回归）", () => {
    const turn = makeTurn();
    const { calls, sink } = makeSink();
    // 工具调用先落调用链卡（tool_call_start 的常规管线）
    applyStreamEvent(
      turn,
      { type: "tool_call_start", messageId: "m", toolCallId: "call-3", toolName: "ui_agent_plan" },
      { isActiveSession: true },
      sink
    );
    applyUiComponentResult(
      turn,
      {
        rendered: true,
        component: "ui_agent_plan",
        props: { steps: [{ id: "s1", title: "步骤一", status: "done" }] },
      },
      "call-3",
      sink
    );
    expect(turn.cards).toHaveLength(0);
    expect(calls).toHaveLength(1);
    expect(calls[0].steps[0].title).toBe("步骤一");
    // 无 ctx（旧调用形态，仅测试直调存在）：维持旧行为——不过门控、sessionId 缺省
    expect(calls[0].sessionId).toBeUndefined();
  });

  it("ui_file_tree / ui_trajectory 统一落 ui 卡片（props 原样透传给 registry 适配器）", () => {
    const turn = makeTurn();
    const { sink } = makeSink();
    applyUiComponentResult(
      turn,
      { rendered: true, component: "ui_file_tree", props: { title: "文件树", tree: [{ path: "src" }] } },
      "call-4",
      sink
    );
    applyUiComponentResult(
      turn,
      { rendered: true, component: "ui_trajectory", props: { events: [{ id: "e1", lane: "tool", role: "tool", title: "t", turn: 1 }] } },
      "call-5",
      sink
    );
    expect(turn.cards!.map((c) => c.type)).toEqual(["ui", "ui"]);
    expect(turn.cards![0].id).toBe("ui-call-4");
    expect(turn.cards![0].data).toEqual({
      component: "ui_file_tree",
      props: { title: "文件树", tree: [{ path: "src" }] },
    });
    expect(turn.cards![1].id).toBe("ui-call-5");
    expect(turn.cards![1].data.component).toBe("ui_trajectory");
  });

  it("ui_approval_card 直接渲染（无挂起）→ 落 ui 卡（只读审批卡演示）", () => {
    const turn = makeTurn();
    applyUiComponentResult(
      turn,
      { rendered: true, component: "ui_approval_card", props: { title: "x" } },
      "call-6",
      makeSink().sink
    );
    // 修复前无条件丢弃 → 只剩裸工具调用卡（「审批卡没有正确渲染」根因）
    expect(turn.cards!.map((c) => c.id)).toEqual(["ui-call-6"]);
    expect(turn.cards![0].type).toBe("ui");
    expect(turn.cards![0].data.component).toBe("ui_approval_card");
    // 伴生 call 卡被双卡治理移除，blocks 占位同步
    expect(turn.blocks!.some((b) => b.kind === "card" && b.cardId === "call-6")).toBe(false);
  });

  it("ui_approval_card HITL 挂起回声（同 toolCallId 已有审批卡）→ 不重复建卡", () => {
    const turn = makeTurn();
    // 模拟 suspended 事件已落审批卡（actionId = toolCallId）
    turn.cards = [
      {
        id: "approval-call-6",
        type: "approval",
        data: { actionId: "call-6", status: "pending" },
      } as unknown as ActionCard,
    ];
    applyUiComponentResult(
      turn,
      { rendered: true, component: "ui_approval_card", props: { title: "x" } },
      "call-6",
      makeSink().sink
    );
    expect(turn.cards!.map((c) => c.id)).toEqual(["approval-call-6"]); // 不新增 ui 卡
  });

  it("同一 toolCallId 的工具结果重放自动去重", () => {
    const turn = makeTurn();
    const { sink } = makeSink();
    const payload = {
      rendered: true,
      component: "ui_metric_chart",
      props: { title: "QPS", series: [] },
    };
    applyUiComponentResult(turn, payload, "call-dup", sink);
    applyUiComponentResult(turn, payload, "call-dup", sink);
    expect(turn.cards).toHaveLength(1);
  });

  it("无 component 的非法载荷安全忽略", () => {
    const turn = makeTurn();
    applyUiComponentResult(turn, { foo: 1 }, "call-7", makeSink().sink);
    applyUiComponentResult(turn, null, "call-8", makeSink().sink);
    applyUiComponentResult(turn, undefined, "call-9", makeSink().sink);
    expect(turn.cards).toHaveLength(0);
  });
});

describe("输出时序块 blocks（审批卡回到发生位置）", () => {
  it("suspended 卡片插入文本流，后续 text_delta 归入新文本块", () => {
    const turn = makeTurn();
    const { sink } = makeSink();
    applyStreamEvent(turn, { type: "text_delta", delta: "先分析", messageId: "m" }, { isActiveSession: true }, sink);
    applyStreamEvent(
      turn,
      { type: "suspended", actionId: "a1", toolName: "bash_run", args: {}, timeoutMs: 60000 },
      { isActiveSession: true },
      sink
    );
    applyStreamEvent(
      turn,
      { type: "resumed", actionId: "a1", payload: { approved: true } },
      { isActiveSession: true },
      sink
    );
    applyStreamEvent(turn, { type: "text_delta", delta: "再继续", messageId: "m" }, { isActiveSession: true }, sink);

    expect(turn.content).toBe("先分析再继续");
    expect(turn.blocks).toEqual([
      { kind: "text", content: "先分析" },
      { kind: "card", cardId: "a1" },
      { kind: "text", content: "再继续" },
    ]);
  });

  it("连续 text_delta 合并进同一文本块；toolcall 卡片也按位置入块", () => {
    const turn = makeTurn();
    const { sink } = makeSink();
    applyStreamEvent(turn, { type: "text_delta", delta: "A", messageId: "m" }, { isActiveSession: true }, sink);
    applyStreamEvent(turn, { type: "text_delta", delta: "B", messageId: "m" }, { isActiveSession: true }, sink);
    applyStreamEvent(
      turn,
      { type: "tool_call_start", messageId: "m", toolCallId: "c1", toolName: "fs_read" },
      { isActiveSession: true },
      sink
    );
    expect(turn.blocks).toEqual([
      { kind: "text", content: "AB" },
      { kind: "card", cardId: "call-c1" },
    ]);
  });

  it("无块信息的旧数据由视图回退 content+cards 两段式（blocks 为 undefined 不报错）", () => {
    const turn = makeTurn();
    delete (turn as Partial<TurnView>).blocks;
    const { sink } = makeSink();
    applyStreamEvent(turn, { type: "text_delta", delta: "x", messageId: "m" }, { isActiveSession: true }, sink);
    expect(turn.blocks).toEqual([{ kind: "text", content: "x" }]);
  });
});

// 双卡治理（决策 A）：纯展示 UI 工具成功出业务卡后，伴生 VaToolCallCard 被移除；
// L1/L2/L3 交互工具保留审计轨迹；失败路径不产出业务卡、call 卡保留报错详情。
describe("双卡治理（纯 UI 工具调用卡抑制）", () => {
  function turnWithCallCard(toolCallId: string): TurnView {
    const turn = makeTurn();
    applyStreamEvent(
      turn,
      { type: "tool_call_start", messageId: "m", toolCallId, toolName: "ui_metric_chart" },
      { isActiveSession: true },
      makeSink().sink
    );
    return turn;
  }

  it("成功产出业务卡：call 卡与其 blocks 占位一并移除", () => {
    const turn = turnWithCallCard("c-metric");
    applyStreamEvent(
      turn,
      {
        type: "tool_call_result",
        toolName: "ui_metric_chart",
        toolCallId: "c-metric",
        status: "done",
        data: { rendered: true, component: "ui_metric_chart", props: { title: "QPS", series: [] } },
      },
      { isActiveSession: true },
      makeSink().sink
    );
    const ids = turn.cards!.map((c) => c.id);
    expect(ids).toEqual(["ui-c-metric"]);
    expect(turn.blocks!.some((b) => b.kind === "card" && b.cardId === "call-c-metric")).toBe(false);
  });

  it("失败路径：无业务卡，call 卡保留（展示报错详情）", () => {
    const turn = turnWithCallCard("c-err");
    applyStreamEvent(
      turn,
      { type: "tool_call_result", toolName: "ui_metric_chart", toolCallId: "c-err", status: "error", error: "boom" },
      { isActiveSession: true },
      makeSink().sink
    );
    expect(turn.cards!.map((c) => c.id)).toEqual(["call-c-err"]);
    expect(turn.cards![0].data.status).toBe("error");
  });

  it("L1/L2/L3 交互工具 HITL 挂起回声：call 卡保留（审计轨迹），交互结果不额外落通用 ui 卡", () => {
    for (const [toolCallId, component, extra] of [
      ["c-l1", "ui_approval_card", {}],
      ["c-l2", "ui_option_picker", { options: [{ id: "a", label: "A" }] }],
    ] as const) {
      const turn = turnWithCallCard(toolCallId);
      // 挂起回声场景前置：同 toolCallId 已有挂起卡（approval/form）
      turn.cards!.push({
        id: `susp-${toolCallId}`,
        type: component === "ui_approval_card" ? "approval" : "form",
        data: { actionId: toolCallId, status: "pending" },
      } as unknown as ActionCard);
      applyStreamEvent(
        turn,
        {
          type: "tool_call_result",
          toolName: component,
          toolCallId,
          status: "done",
          data: { rendered: true, component, props: { status: "submitted", ...extra } },
        },
        { isActiveSession: true },
        makeSink().sink
      );
      // 挂起卡保留、call 卡保留、不新增 ui 卡
      expect(turn.cards!.some((c) => c.id === `susp-${toolCallId}`)).toBe(true);
      expect(turn.cards!.some((c) => c.id === `call-${toolCallId}`)).toBe(true);
      expect(turn.cards!.some((c) => c.id === `ui-${toolCallId}`)).toBe(false);
    }
  });

  it("ui_agent_plan 挂起回声：planSteps 同步 + call 卡移除（更新纪律下避免堆积），挂起卡保留", () => {
    const turn = turnWithCallCard("c-l3");
    turn.cards!.push({
      id: "susp-c-l3",
      type: "form",
      data: { actionId: "c-l3", status: "pending" },
    } as unknown as ActionCard);
    applyStreamEvent(
      turn,
      {
        type: "tool_call_result",
        toolName: "ui_agent_plan",
        toolCallId: "c-l3",
        status: "done",
        data: { rendered: true, component: "ui_agent_plan", props: { status: "submitted", steps: [{ id: "s1", title: "a", status: "pending" }] } },
      },
      { isActiveSession: true },
      makeSink().sink
    );
    expect(turn.cards!.some((c) => c.id === "susp-c-l3")).toBe(true);
    expect(turn.cards!.some((c) => c.id === "call-c-l3")).toBe(false);
    expect(turn.cards!.some((c) => c.id === "ui-c-l3")).toBe(false);
  });

  it("L1/L2/L3 交互工具直接渲染（无挂起卡）→ 落通用 ui 卡（只读呈现）", () => {
    // L2（ui_option_picker）落 default 分支 → ui 卡替换 call 卡（双卡治理）
    const l2Turn = turnWithCallCard("d-l2");
    applyStreamEvent(
      l2Turn,
      {
        type: "tool_call_result",
        toolName: "ui_option_picker",
        toolCallId: "d-l2",
        status: "done",
        data: { rendered: true, component: "ui_option_picker", props: { status: "submitted", options: [{ id: "a", label: "A" }] } },
      },
      { isActiveSession: true },
      makeSink().sink
    );
    expect(l2Turn.cards!.map((c) => c.id)).toEqual(["ui-d-l2"]);
    expect(l2Turn.cards![0].type).toBe("ui");

    // L3（ui_agent_plan）走专属 planSteps/DockedPlanBar 通道；更新纪律（每步重发）下
    // call 卡随结果移除——保留会按步堆积并膨胀摘要条工具计数（评审 Required 回归）
    const l3Turn = turnWithCallCard("d-l3");
    applyStreamEvent(
      l3Turn,
      {
        type: "tool_call_result",
        toolName: "ui_agent_plan",
        toolCallId: "d-l3",
        status: "done",
        data: { rendered: true, component: "ui_agent_plan", props: { status: "submitted", steps: [{ id: "s1", title: "a", status: "pending" }] } },
      },
      { isActiveSession: true },
      makeSink().sink
    );
    expect(l3Turn.cards!.some((c) => c.id === "call-d-l3")).toBe(false);
    expect(l3Turn.cards!.some((c) => c.id === "ui-d-l3")).toBe(false);
  });
});
