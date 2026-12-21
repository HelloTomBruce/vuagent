/**
 * Agent Component Registry 测试（TASK-013）
 * - 模块无顶层副作用：导入后默认注册表为空（tree-shaking 前提）
 * - setupDefaultAgentRegistry() 显式注册内置组件且幂等
 * - propAdapter 对模型输出的脏 args 做空值/类型兜底
 */
import { describe, expect, it } from "vitest";
import {
  getAgentComponent,
  setupDefaultAgentRegistry,
} from "../src/runtime/registry";
import { formFieldErrors } from "../src/runtime/form-errors";
import { clearPlanStepsMirror, getPlanStepsMirror } from "../src/runtime/plan-steps-mirror";

describe("Agent Registry - 无顶层副作用", () => {
  it("仅导入模块时默认注册表为空", () => {
    expect(getAgentComponent("ui_approval_card")).toBeUndefined();
    expect(getAgentComponent("ui_trajectory")).toBeUndefined();
  });
});

describe("Agent Registry - setupDefaultAgentRegistry", () => {
  it("显式调用后注册全部内置组件，且重复调用幂等", () => {
    setupDefaultAgentRegistry();
    const approval = getAgentComponent("ui_approval_card");
    expect(approval).toBeTruthy();
    expect(getAgentComponent("ui_trajectory")).toBeTruthy();
    expect(getAgentComponent("ui_code_diff")).toBeTruthy();
    expect(getAgentComponent("ui_metric_chart")).toBeTruthy();
    expect(getAgentComponent("ui_terminal_log")).toBeTruthy();
    expect(getAgentComponent("ui_agent_plan")).toBeTruthy();
    expect(getAgentComponent("ui_file_tree")).toBeTruthy();
    // TASK-077 协议卡片扩展批
    expect(getAgentComponent("ui_task_board")).toBeTruthy();
    expect(getAgentComponent("ui_change_summary")).toBeTruthy();
    expect(getAgentComponent("ui_comment_thread")).toBeTruthy();
    expect(getAgentComponent("ui_ai_answer")).toBeTruthy();

    // 幂等：再次调用不覆盖、不报错
    setupDefaultAgentRegistry();
    expect(getAgentComponent("ui_approval_card")).toBe(approval);
  });
});

describe("ui_terminal_log propAdapter（统一卡片投影）", () => {
  it("结构化引擎投影字段 → 组装本地化状态行与 stdout/stderr/hint", () => {
    setupDefaultAgentRegistry();
    const entry = getAgentComponent("ui_terminal_log")!;
    const adapted = entry.propAdapter!(
      {
        command: "rm -rf /tmp/x",
        stdout: "",
        stderr: "denied",
        exitCode: -1,
        status: "error",
        enforcement: "seatbelt",
        hint: "沙箱策略拒绝",
      },
      { toolCallId: "t1", status: "done" }
    ) as { title: string; lines: Array<{ text: string; kind?: string }> };
    expect(adapted.title).toContain("bash_run");
    expect(adapted.lines[0].text).toContain("macOS 系统沙箱");
    expect(adapted.lines[0].text).toContain("exit -1");
    expect(adapted.lines[1]).toEqual({ text: "$ rm -rf /tmp/x", kind: "cmd" });
    expect(adapted.lines.at(-1)).toEqual({ text: "沙箱策略拒绝", kind: "warn" });
  });

  it("兼容历史 { title, lines } 形态，脏行被过滤", () => {
    setupDefaultAgentRegistry();
    const entry = getAgentComponent("ui_terminal_log")!;
    const adapted = entry.propAdapter!(
      { title: "Build", lines: ["$ pnpm build", { text: "ok", kind: "ok" }, { bad: 1 }, null] },
      { toolCallId: "t1", status: "done" }
    ) as { title: string; lines: Array<{ text: string; kind?: string } | string> };
    expect(adapted.title).toBe("Build");
    expect(adapted.lines).toEqual(["$ pnpm build", { text: "ok", kind: "ok" }]);
  });
});

describe("Agent Registry - propAdapter 容错", () => {
  const ctx = { toolCallId: "t1", status: "executing" as const };

  it("approval: args 为 null 时兜底为默认审批单", () => {
    setupDefaultAgentRegistry();
    const entry = getAgentComponent("ui_approval_card")!;
    const props = entry.propAdapter!(null as unknown as Record<string, any>, ctx);
    // 默认标题下沉到 VaApprovalCard 组件层（TASK-112）：adapter 只透传，title 为 undefined
    // → 组件按「无 toolName → 审批申请」派生默认标题
    expect(props.title).toBeUndefined();
    // executing 态且无 countdown 字段 → 不限时（undefined）
    expect(props.countdown).toBeUndefined();
    expect(props.risk).toBeUndefined();
    // streaming 态恒为 0（未执行完不启动倒计时）
    const streaming = entry.propAdapter!(null as unknown as Record<string, any>, {
      ...ctx,
      status: "streaming" as const,
    });
    expect(streaming.countdown).toBe(0);
    expect(streaming.title).toBeUndefined();
  });

  it("approval: 字段类型错乱时不透出脏值", () => {
    const entry = getAgentComponent("ui_approval_card")!;
    const props = entry.propAdapter!(
      { title: 123, risk: "bogus", countdown: "30", shortcuts: "yes" },
      ctx,
    );
    // title 脏值（123）经 asString 清洗为 undefined → 组件层默认标题接管
    expect(props.title).toBeUndefined();
    expect(props.risk).toBeUndefined();
    expect(props.countdown).toBeUndefined(); // "30" 非 number → 兜底
    expect(props.shortcuts).toBe(true); // executing 态兜底
  });

  it("approval: 不透出模型 args 中的 approveShortcut（安全默认不可被模型开启）", () => {
    const entry = getAgentComponent("ui_approval_card")!;
    const props = entry.propAdapter!({ title: "t", approveShortcut: true }, ctx);
    expect("approveShortcut" in props).toBe(false);
  });

  it("metric_chart: 枚举与数组兜底", () => {
    const entry = getAgentComponent("ui_metric_chart")!;
    const props = entry.propAdapter!({ chartType: "pie", series: "not-array" }, ctx);
    expect(props.chartType).toBe("bar");
    expect(props.series).toEqual([]);
    expect(props.title).toBe("指标趋势");
  });

  it("code_diff: 文本缺省为空串、layout 枚举兜底", () => {
    const entry = getAgentComponent("ui_code_diff")!;
    const props = entry.propAdapter!({}, ctx);
    expect(props.oldText).toBe("");
    expect(props.newText).toBe("");
    expect(props.layout).toBe("unified");
  });

  it("approval: onDeny 回传时非法 reason 归一为 manual（信封形态）", () => {
    const payloads: unknown[] = [];
    const entry = getAgentComponent("ui_approval_card")!;
    const props = entry.propAdapter!({ title: "t" }, {
      ...ctx,
      onSubmitAction: (p: unknown) => {
        payloads.push(p);
      },
    });
    props.onDeny({ weird: true });
    expect(payloads).toEqual([
      {
        kind: "submit",
        values: { approved: false, note: "manual" },
        meta: { editedFields: [] },
      },
    ]);
  });

  it("task_board: columns/tasks 非数组兜底为空数组", () => {
    const entry = getAgentComponent("ui_task_board")!;
    const props = entry.propAdapter!({ columns: null, tasks: "bad" }, ctx);
    expect(props.columns).toEqual([]);
    expect(props.tasks).toEqual([]);
  });

  it("change_summary: 数值字段类型兜底", () => {
    const entry = getAgentComponent("ui_change_summary")!;
    const props = entry.propAdapter!(
      { files: [{ path: "a.ts" }], duration: "120", toolCalls: NaN, finishedAt: 123 },
      ctx,
    );
    expect(props.files).toEqual([{ path: "a.ts" }]);
    expect(props.duration).toBeUndefined();
    expect(props.toolCalls).toBeUndefined();
    expect(props.finishedAt).toBe(123);
  });

  it("comment_thread: 契约卡关闭输入框（记录态不做无后端发布交互）", () => {
    const entry = getAgentComponent("ui_comment_thread")!;
    const props = entry.propAdapter!({ comments: [{ id: "c1", author: "agent", text: "x" }] }, ctx);
    expect(props.composer).toBe(false);
    expect(props.comments).toHaveLength(1);
    expect(props.maxHeight).toBe(360);
  });

  it("ai_answer: answer 缺省为空串，streaming 跟随 status", () => {
    const entry = getAgentComponent("ui_ai_answer")!;
    const executing = entry.propAdapter!({ sources: [] }, ctx);
    expect(executing.answer).toBe("");
    expect(executing.streaming).toBe(false);
    const streaming = entry.propAdapter!({}, { ...ctx, status: "streaming" as const });
    expect(streaming.streaming).toBe(true);
  });
});

describe("Agent Registry - 交互信封（TASK-090，设计文档 §3）", () => {
  const ctx = { toolCallId: "t1", status: "executing" as const };

  const collectPayloads = () => {
    const payloads: unknown[] = [];
    const entry = getAgentComponent("ui_approval_card")!;
    const props = entry.propAdapter!({ title: "t" }, {
      ...ctx,
      onSubmitAction: (p: unknown) => {
        payloads.push(p);
      },
    });
    return { props, payloads };
  };

  it("approval_card 声明 L1 交互等级（决策型，非纯展示）", () => {
    setupDefaultAgentRegistry();
    expect(getAgentComponent("ui_approval_card")!.interaction).toEqual({ level: "L1" });
    // 纯展示组件不声明 interaction（缺省 L0，无回传通道）
    expect(getAgentComponent("ui_trajectory")!.interaction).toBeUndefined();
  });

  it("onApprove 产出 submit 信封：values.approved=true", () => {
    const { props, payloads } = collectPayloads();
    props.onApprove();
    expect(payloads).toEqual([
      {
        kind: "submit",
        values: { approved: true },
        meta: { editedFields: [] },
      },
    ]);
  });

  it("onDeny 产出 submit 信封的 values 形态（deny 不是 cancel）", () => {
    const { props, payloads } = collectPayloads();
    props.onDeny("timeout");
    expect(payloads).toEqual([
      {
        kind: "submit",
        values: { approved: false, note: "timeout" },
        meta: { editedFields: [] },
      },
    ]);
    // 信封形状快照：判别联合的 kind/values/meta 三要素齐全，无旧形态 approved/reason 顶属 key
    const envelope = payloads[0] as Record<string, any>;
    expect(Object.keys(envelope).sort()).toEqual(["kind", "meta", "values"]);
    expect("approved" in envelope).toBe(false);
  });

  it("双保险：非 executing 态组件内自查仍然拦截（渲染层守卫之外）", () => {
    const payloads: unknown[] = [];
    const entry = getAgentComponent("ui_approval_card")!;
    const props = entry.propAdapter!({ title: "t" }, {
      toolCallId: "t1",
      status: "done" as const,
      onSubmitAction: (p: unknown) => {
        payloads.push(p);
      },
    });
    props.onApprove();
    props.onDeny("manual");
    expect(payloads).toEqual([]);
  });
});

describe("Agent Registry - ui_agent_plan L3 协作回传（Phase 3，设计文档 §2/§3）", () => {
  const PLAN_ARGS = {
    title: "发布计划",
    editable: true,
    collaborative: true,
    steps: [
      { id: "s1", title: "构建镜像", status: "done" },
      { id: "s2", title: "推送仓库", status: "error" },
    ],
  };

  const collectProps = (
    args: Record<string, any>,
    status: "streaming" | "executing" | "done" | "error" = "executing",
  ) => {
    const payloads: unknown[] = [];
    // 镜像是模块级共享态：本地模式下它决定 submit 是否携带 steps——逐用例清零
    clearPlanStepsMirror("call-plan-1");
    const entry = getAgentComponent("ui_agent_plan")!;
    const ctx = {
      toolCallId: "call-plan-1",
      status,
      onSubmitAction: (p: unknown) => {
        payloads.push(p);
      },
    };
    const props = entry.propAdapter!(args, ctx);
    return { props, payloads, ctx };
  };

  it("interaction 声明：L3 + local edits-until-submit + timeoutMeaning cancel + 静态 resultSchema（steps/retryStepId）", () => {
    setupDefaultAgentRegistry();
    const interaction = getAgentComponent("ui_agent_plan")!.interaction!;
    expect(interaction.level).toBe("L3");
    expect(interaction.local).toBe("edits-until-submit");
    expect(interaction.timeoutMeaning).toBe("cancel");
    const schema = interaction.resultSchema as Record<string, unknown>;
    expect(schema.type).toBe("object");
    const properties = schema.properties as Record<string, Record<string, unknown>>;
    expect(properties.steps.type).toBe("array");
    expect(properties.retryStepId.type).toBe("string");
    // deriveResultSchema 不声明（形状静态，与 ui_form 的 args 派生形态二选一）
    expect(interaction.deriveResultSchema).toBeUndefined();
  });

  it("本地优先：update:steps → 零信封发射，编辑只写本地镜像（脏步骤丢弃）", () => {
    const { props, payloads } = collectProps(PLAN_ARGS);
    (props as Record<string, any>)["onUpdate:steps"]([
      { id: "s1", title: "构建镜像（改名）", status: "done", bogus: "extra" },
      { id: "s2", title: "推送仓库", status: "error" },
      { title: "脏项缺 id" },
      null,
      "str",
      { id: "s3", title: "新增步骤" },
    ]);
    // 编辑零网络来回：不发射任何信封
    expect(payloads).toEqual([]);
    // 编辑进镜像（逐项收敛、脏数据丢弃），驱动 propAdapter 回显
    expect(getPlanStepsMirror("call-plan-1")).toEqual([
      { id: "s1", title: "构建镜像（改名）", status: "done" },
      { id: "s2", title: "推送仓库", status: "error" },
      { id: "s3", title: "新增步骤" },
    ]);
  });

  it("collaborative=true + executing：retry（未编辑）→ submit {retryStepId}（终态唤醒重试，同现状）", async () => {
    const { props, payloads } = collectProps(PLAN_ARGS);
    (props as Record<string, any>).onRetry({ id: "s2", title: "推送仓库", status: "error" });
    expect(payloads).toEqual([
      {
        kind: "submit",
        values: { retryStepId: "s2" },
        meta: { editedFields: ["retryStepId"] },
      },
    ]);
    // 信封形状快照：判别联合三要素，无旧形态顶属 key
    const envelope = payloads[0] as Record<string, any>;
    expect(Object.keys(envelope).sort()).toEqual(["kind", "meta", "values"]);
    // 终态镜像清理（随提交结果异步裁决，flush 微任务）
    await Promise.resolve();
    await Promise.resolve();
    expect(getPlanStepsMirror("call-plan-1")).toBeUndefined();
  });

  it("本地优先：编辑后 retry → submit {steps, retryStepId} 全量（editedFields 保真）", async () => {
    const { props, payloads } = collectProps(PLAN_ARGS);
    const p = props as Record<string, any>;
    p["onUpdate:steps"]([{ id: "s1", title: "构建镜像（改名）", status: "done" }]);
    p.onRetry({ id: "s2", title: "推送仓库", status: "error" });
    expect(payloads).toEqual([
      {
        kind: "submit",
        values: {
          steps: [{ id: "s1", title: "构建镜像（改名）", status: "done" }],
          retryStepId: "s2",
        },
        meta: { editedFields: ["steps", "retryStepId"] },
      },
    ]);
    await Promise.resolve();
    await Promise.resolve();
    expect(getPlanStepsMirror("call-plan-1")).toBeUndefined();
  });

  it("retry 脏步骤（id 非法/缺失）不发射", () => {
    const { props, payloads } = collectProps(PLAN_ARGS);
    const p = props as Record<string, any>;
    p.onRetry({ id: 42, title: "x" });
    p.onRetry({ title: "无 id" });
    p.onRetry(null);
    p.onRetry(undefined);
    expect(payloads).toEqual([]);
  });

  it("confirm（未编辑）→ submit 空 values（终态，同现状）", async () => {
    const { props, payloads } = collectProps(PLAN_ARGS);
    (props as Record<string, any>).onConfirm();
    expect(payloads).toEqual([{ kind: "submit", values: {}, meta: { editedFields: [] } }]);
    await Promise.resolve();
    await Promise.resolve();
    expect(getPlanStepsMirror("call-plan-1")).toBeUndefined();
  });

  it("本地优先：编辑后 confirm → submit {steps} 全量 + editedFields [steps]（修复 patch 时代信号丢失）", async () => {
    const { props, payloads } = collectProps(PLAN_ARGS);
    const p = props as Record<string, any>;
    p["onUpdate:steps"]([
      { id: "s1", title: "构建镜像（改名）", status: "done" },
      { id: "s2", title: "推送仓库", status: "error" },
    ]);
    p.onConfirm();
    expect(payloads).toEqual([
      {
        kind: "submit",
        values: {
          steps: [
            { id: "s1", title: "构建镜像（改名）", status: "done" },
            { id: "s2", title: "推送仓库", status: "error" },
          ],
        },
        meta: { editedFields: ["steps"] },
      },
    ]);
    await Promise.resolve();
    await Promise.resolve();
    expect(getPlanStepsMirror("call-plan-1")).toBeUndefined();
  });

  // ---- 失败可恢复语义（评审 Required 修复回归）：镜像生命周期随提交结果裁决 ----

  it("失败可恢复：confirm 提交 reject → 草稿原样回写镜像（不丢用户编辑），重提交仍全量 edited 口径", async () => {
    const payloads: unknown[] = [];
    clearPlanStepsMirror("call-plan-1");
    const entry = getAgentComponent("ui_agent_plan")!;
    let calls = 0;
    const ctx = {
      toolCallId: "call-plan-1",
      status: "executing" as const,
      onSubmitAction: async (p: unknown) => {
        calls += 1;
        payloads.push(p);
        if (calls === 1) throw new Error("network down"); // 第一次提交失败
      },
    };
    const props = entry.propAdapter!(PLAN_ARGS, ctx) as Record<string, any>;
    props["onUpdate:steps"]([{ id: "s1", title: "改名后的步骤", status: "done" }]);
    props.onConfirm();
    await Promise.resolve();
    await Promise.resolve();
    // 失败：镜像原样回写——propAdapter 回显用户编辑、草稿不丢
    expect(getPlanStepsMirror("call-plan-1")).toEqual([{ id: "s1", title: "改名后的步骤", status: "done" }]);
    // 重提交：仍是全量 edited 口径（不退化为 {} 未编辑）
    props.onConfirm();
    await Promise.resolve();
    await Promise.resolve();
    expect(payloads[1]).toEqual({
      kind: "submit",
      values: { steps: [{ id: "s1", title: "改名后的步骤", status: "done" }] },
      meta: { editedFields: ["steps"] },
    });
  });

  it("失败可恢复：宿主 422 不抛错形态（写入 fieldErrors 通道）→ 镜像保留待重填", async () => {
    clearPlanStepsMirror("call-plan-1");
    formFieldErrors.set("call-plan-1", { steps: "步骤校验失败" });
    const entry = getAgentComponent("ui_agent_plan")!;
    const ctx = {
      toolCallId: "call-plan-1",
      status: "executing" as const,
      // 宿主（CardRenderer 形态）：422 不抛错，写 fieldErrors 通道后 resolve
      onSubmitAction: async () => {
        formFieldErrors.set("call-plan-1", { steps: "步骤校验失败" });
      },
    };
    const props = entry.propAdapter!(PLAN_ARGS, ctx) as Record<string, any>;
    props["onUpdate:steps"]([{ id: "s1", title: "用户编辑", status: "pending" }]);
    props.onConfirm();
    await Promise.resolve();
    await Promise.resolve();
    // fieldErrors 通道有内容 = 失败信号 → 镜像保留，用户编辑不回弹
    expect(getPlanStepsMirror("call-plan-1")).toEqual([{ id: "s1", title: "用户编辑", status: "pending" }]);
    formFieldErrors.delete("call-plan-1");
  });

  it("dirty 精确化：改回原值 → 镜像清零（editedFields 不谎报）", async () => {
    const { props, payloads } = collectProps(PLAN_ARGS);
    const p = props as Record<string, any>;
    p["onUpdate:steps"]([{ id: "s1", title: "改名", status: "done" }]);
    expect(getPlanStepsMirror("call-plan-1")).toBeDefined();
    p["onUpdate:steps"](PLAN_ARGS.steps); // 改回原始值
    expect(getPlanStepsMirror("call-plan-1")).toBeUndefined();
    p.onConfirm();
    // 未编辑口径：空 values + 空 editedFields
    expect(payloads).toEqual([{ kind: "submit", values: {}, meta: { editedFields: [] } }]);
  });

  it("cancel → cancel 信封（终态一等公民，非错误）", () => {
    const { props, payloads } = collectProps(PLAN_ARGS);
    (props as Record<string, any>).onCancel();
    expect(payloads).toEqual([{ kind: "cancel" }]);
  });

  it("双保险：发射前 ctx.status 自查——闭包存活期间状态翻转为非 executing 后全部拦截", () => {
    const { props, payloads, ctx } = collectProps(PLAN_ARGS, "executing");
    (ctx as { status: string }).status = "done";
    const p = props as Record<string, any>;
    p["onUpdate:steps"]([{ id: "s1", title: "x" }]);
    p.onRetry({ id: "s2", title: "x" });
    p.onConfirm();
    p.onCancel();
    expect(payloads).toEqual([]);
  });

  it("非 executing（done/streaming）：propAdapter 不透出任何协作通道（渲染层守卫之外第一道收敛）", () => {
    for (const status of ["done", "streaming"] as const) {
      const { props } = collectProps(PLAN_ARGS, status);
      expect("collaborative" in props).toBe(false);
      expect("onUpdate:steps" in props).toBe(false);
      expect("onRetry" in props).toBe(false);
      expect("onConfirm" in props).toBe(false);
      expect("onCancel" in props).toBe(false);
      expect("fieldErrors" in props).toBe(false);
    }
  });

  it("collaborative 缺省/false：输出不含协作 prop（视觉/行为零变化回归）", () => {
    const { props } = collectProps(
      { title: "t", editable: true, steps: [{ id: "a", title: "A" }] },
      "executing",
    );
    expect("collaborative" in props).toBe(false);
    expect("onConfirm" in props).toBe(false);
    expect(props.steps).toEqual([{ id: "a", title: "A" }]);
    const off = collectProps({ collaborative: false }, "executing");
    expect("collaborative" in off.props).toBe(false);
  });

  it("fieldErrors 通道：formFieldErrors 写入 → 协作态透传（L3 422 就地回显）", () => {
    formFieldErrors.set("call-plan-1", { steps: "步骤数组应为对象列表" });
    const { props } = collectProps(PLAN_ARGS);
    expect((props as Record<string, any>).fieldErrors).toEqual({
      steps: "步骤数组应为对象列表",
    });
    formFieldErrors.delete("call-plan-1");
  });

  it("渲染 steps 收敛：脏步骤丢弃、非法字段剥离（不可信 args 守卫，同 ui_form 先例）", () => {
    const { props } = collectProps({
      steps: [
        { id: "ok", title: "正常", status: "done", detail: "d", startedAt: 1, duration: 2 },
        { id: 123, title: "坏id" },
        { id: "no-title" },
        { id: "bad-status", title: "坏status", status: "hacker" },
        null,
        "str",
      ],
    });
    expect(props.steps).toEqual([
      { id: "ok", title: "正常", status: "done", detail: "d", startedAt: 1, duration: 2 },
      { id: "bad-status", title: "坏status" },
    ]);
  });
});

// L2 数组口径组件（option_picker / data_table）：422 fieldErrors 经 form-errors
// 通道（Record）→ propAdapter 按组件口径转换为 {path,message}[] 透传；
// 通道为空时不落键（props 形状与零错误基线一致）。
describe("Agent Registry - L2 数组口径组件 fieldErrors 通道", () => {
  const PICKER_ARGS = {
    title: "选择",
    options: [
      { id: "a", label: "A" },
      { id: "b", label: "B" },
    ],
  };
  const TABLE_ARGS = {
    title: "表格",
    columns: [{ key: "name", label: "名称", type: "text" }],
    rows: [],
  };
  const noopCtx = { status: "executing", toolCallId: "call-l2-fe" } as any;

  it("通道为空：fieldErrors 键不落 props（两组件同口径）", () => {
    const picker = getAgentComponent("ui_option_picker")!.propAdapter!(PICKER_ARGS, noopCtx) as Record<string, any>;
    const table = getAgentComponent("ui_data_table")!.propAdapter!(TABLE_ARGS, noopCtx) as Record<string, any>;
    expect("fieldErrors" in picker).toBe(false);
    expect("fieldErrors" in table).toBe(false);
  });

  it("通道写入（Record）：转换为数组形态透传（422 就地回显）", () => {
    formFieldErrors.set("call-l2-fe", { selected: "至少选择一项", "/values/0/name": "第 1 行名称必填" });
    const picker = getAgentComponent("ui_option_picker")!.propAdapter!(PICKER_ARGS, noopCtx) as Record<string, any>;
    const table = getAgentComponent("ui_data_table")!.propAdapter!(TABLE_ARGS, noopCtx) as Record<string, any>;
    expect(picker.fieldErrors).toEqual([
      { path: "/selected", message: "至少选择一项" },
      { path: "/values/0/name", message: "第 1 行名称必填" },
    ]);
    expect(table.fieldErrors).toEqual([
      { path: "/selected", message: "至少选择一项" },
      { path: "/values/0/name", message: "第 1 行名称必填" },
    ]);
    formFieldErrors.delete("call-l2-fe");
    // 清理后不落键（响应式通道生命周期：终态 clear）
    const pickerAfter = getAgentComponent("ui_option_picker")!.propAdapter!(PICKER_ARGS, noopCtx) as Record<string, any>;
    expect("fieldErrors" in pickerAfter).toBe(false);
  });
});
