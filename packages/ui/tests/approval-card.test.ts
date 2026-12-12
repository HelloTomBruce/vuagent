/**
 * VaApprovalCard 安全语义测试（TASK-013）
 * - 键盘行为：默认 Enter=拒绝（Esc 恒拒绝），仅 approveShortcut=true 时 Enter=批准
 * - 倒计时：暂停/超时自动拒绝语义不变
 * - a11y：role=alertdialog + aria-modal + aria-label
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "@vue/server-renderer";
import { h } from "vue";
import { VaApprovalCard } from "../src/components/approval-card/index";
import { useApprovalCard } from "../src/components/approval-card/useApprovalCard";
import type { ApprovalCardProps } from "../src/components/approval-card/types";
import { getAgentComponent, setupDefaultAgentRegistry } from "../src/runtime/registry";

// composable 直测脱离组件实例，onBeforeUnmount 会告警；属预期噪音，压掉
beforeAll(() => {
  const raw = console.warn;
  vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => {
    if (String(args[0]).includes("onBeforeUnmount is called when there is no active component")) return;
    raw(...args);
  });
});

afterAll(() => {
  vi.restoreAllMocks();
});

function setup(props: Partial<ApprovalCardProps> = {}) {
  const events: Array<{ type: "approve" | "deny" | "approveSession"; reason?: string }> = [];
  const api = useApprovalCard({ title: "危险操作", ...props } as ApprovalCardProps, {
    approve: () => events.push({ type: "approve" }),
    deny: (reason) => events.push({ type: "deny", reason }),
    approveSession: () => events.push({ type: "approveSession" }),
  });
  return { api, events };
}

const keyEvent = (key: string, target: unknown = null) =>
  ({ key, target, preventDefault: vi.fn() }) as unknown as KeyboardEvent;

describe("VaApprovalCard - 键盘安全语义", () => {
  it("默认 Enter 触发拒绝（不是批准）", () => {
    const { api, events } = setup();
    api.onKeydown(keyEvent("Enter"));
    expect(events).toEqual([{ type: "deny", reason: "manual" }]);
    expect(api.result.value).toBe("denied");
  });

  it("默认 Esc 触发拒绝", () => {
    const { api, events } = setup();
    api.onKeydown(keyEvent("Escape"));
    expect(events).toEqual([{ type: "deny", reason: "manual" }]);
  });

  it("approveShortcut=true 时 Enter 才触发批准", () => {
    const { api, events } = setup({ approveShortcut: true });
    api.onKeydown(keyEvent("Enter"));
    expect(events).toEqual([{ type: "approve" }]);
    expect(api.result.value).toBe("approved");
  });

  it("approveShortcut=true 时 Esc 仍为拒绝", () => {
    const { api, events } = setup({ approveShortcut: true });
    api.onKeydown(keyEvent("Escape"));
    expect(events).toEqual([{ type: "deny", reason: "manual" }]);
  });

  it("Enter 落在按钮上时不走快捷键（交给按钮自身 click）", () => {
    const { api, events } = setup();
    const target = { closest: (sel: string) => (sel === "button" ? {} : null) };
    api.onKeydown(keyEvent("Enter", target));
    expect(events).toEqual([]);
  });

  it("已决策后快捷键不再生效", () => {
    const { api, events } = setup({ status: "approved" });
    api.onKeydown(keyEvent("Enter"));
    api.onKeydown(keyEvent("Escape"));
    expect(events).toEqual([]);
  });

  it("决策只生效一次（重复按键不重复 emit）", () => {
    const { api, events } = setup();
    api.onKeydown(keyEvent("Enter"));
    api.onKeydown(keyEvent("Enter"));
    expect(events.length).toBe(1);
  });
});

describe("VaApprovalCard - 倒计时语义（暂停/超时拒绝不变）", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // node 环境无 window，为 useCountdown 提供最小计时器桩（转发到已被 fake 的全局计时器）
    vi.stubGlobal("window", {
      setInterval: (fn: () => void, ms: number) => setInterval(fn, ms),
      clearInterval: (id: ReturnType<typeof setInterval>) => clearInterval(id),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("倒计时到 0 自动拒绝（timeout）", () => {
    const { api, events } = setup({ countdown: 1 });
    expect(api.remaining.value).toBe(1);
    vi.advanceTimersByTime(1100);
    expect(events).toEqual([{ type: "deny", reason: "timeout" }]);
    expect(api.denyReason.value).toBe("timeout");
  });

  it("paused=true 冻结倒计时，恢复后继续并在超时后拒绝", () => {
    const { api, events } = setup({ countdown: 1 });
    api.paused.value = true;
    vi.advanceTimersByTime(3000);
    expect(events).toEqual([]);
    expect(api.remaining.value).toBeGreaterThan(0);

    api.paused.value = false;
    vi.advanceTimersByTime(1100);
    expect(events).toEqual([{ type: "deny", reason: "timeout" }]);
  });

  it("已决策卡片不启动倒计时", () => {
    const { events } = setup({ countdown: 1, status: "approved" });
    vi.advanceTimersByTime(5000);
    expect(events).toEqual([]);
  });
});

describe("VaApprovalCard - SSR a11y 语义", () => {
  it("具备 alertdialog + aria-modal + aria-label，初始可聚焦", async () => {
    const html = await renderToString(h(VaApprovalCard, { title: "删除生产数据库" }));
    expect(html).toContain('role="alertdialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('aria-label="删除生产数据库"');
    expect(html).toContain('tabindex="-1"');
  });

  it("默认标题派生（TASK-112 文案归组件层）：title 缺省时由 toolName 派生；双缺省回退通用标题", async () => {
    // 挂起闸兜底：策略表只给结构化 toolName → 组件派生「工具 [x] 申请权限」
    const withToolName = await renderToString(h(VaApprovalCard, { toolName: "bash_run" }));
    expect(withToolName).toContain("工具 [bash_run] 申请权限");
    expect(withToolName).toContain('aria-label="工具 [bash_run] 申请权限"');

    // 无 toolName（独立使用）→ 通用缺省标题
    const bare = await renderToString(h(VaApprovalCard, {}));
    expect(bare).toContain("审批申请");

    // 显式 title 优先于派生
    const explicit = await renderToString(h(VaApprovalCard, { title: "线上退款", toolName: "refund" }));
    expect(explicit).toContain("线上退款");
    expect(explicit).not.toContain("工具 [refund]");
  });

  it("默认快捷键提示为 Enter/Esc 均拒绝（不暗示 Enter 批准）", async () => {
    const html = await renderToString(h(VaApprovalCard, { title: "t" }));
    expect(html).toContain("Enter / Esc");
    expect(html).not.toContain("批准 ·");
  });

  it("approveShortcut=true 时提示 Enter 批准 · Esc 拒绝", async () => {
    const html = await renderToString(h(VaApprovalCard, { title: "t", approveShortcut: true }));
    expect(html).toContain("Enter");
    expect(html).toContain("批准");
    expect(html).toContain("Esc");
  });

  it("detail 存在时通过 aria-describedby 关联说明文本", async () => {
    const html = await renderToString(h(VaApprovalCard, { title: "t", detail: "将影响 3 张表" }));
    expect(html).toContain("aria-describedby");
    expect(html).toContain("将影响 3 张表");
  });
});

describe("VaApprovalCard - 回传信封形状（TASK-090，设计文档 §3）", () => {
  beforeAll(() => {
    setupDefaultAgentRegistry();
  });

  /** 经注册中心 propAdapter 接线（组件事件 → ctx.onSubmitAction 信封） */
  const wireAdapter = (
    status: "executing" | "done" = "executing",
    args: Record<string, unknown> = { title: "t" },
  ) => {
    const envelopes: unknown[] = [];
    const props = getAgentComponent("ui_approval_card")!.propAdapter!(
      args,
      {
        toolCallId: "tc-env",
        status,
        onSubmitAction: (p: unknown) => {
          envelopes.push(p);
        },
      },
    );
    return { props, envelopes };
  };

  it("approve → submit 信封（values.approved=true，meta.editedFields 空表意『无字段编辑』）", () => {
    const { props, envelopes } = wireAdapter();
    props.onApprove();
    expect(envelopes).toEqual([
      { kind: "submit", values: { approved: true }, meta: { editedFields: [] } },
    ]);
  });

  it("deny 是 submit 的 values 形态而非 cancel（cancel 留给关闭/放弃语义）", () => {
    const { props, envelopes } = wireAdapter();
    props.onDeny("manual");
    expect(envelopes).toEqual([
      { kind: "submit", values: { approved: false, note: "manual" }, meta: { editedFields: [] } },
    ]);
    // 形状守卫：kind 判别位必须是 submit，不允许出现 cancel
    expect((envelopes[0] as any).kind).toBe("submit");
  });

  it("超时拒绝以 note=timeout 携带（超时的权威裁决在 server，客户端仅展示性标记）", () => {
    const { props, envelopes } = wireAdapter();
    props.onDeny("timeout");
    expect((envelopes[0] as any).values).toEqual({ approved: false, note: "timeout" });
  });

  it("非 executing 态组件内自查拦截（渲染层守卫之外的双保险）", () => {
    const { props, envelopes } = wireAdapter("done");
    props.onApprove();
    props.onDeny("manual");
    expect(envelopes).toEqual([]);
  });

  // ───────── M5 自主权阶梯：本会话总是允许（sandbox-hardfloor-plan §8）─────────

  it("审批闸兜底挂起（suspensionGate）才提供第三按钮；模型自声明卡不提供", () => {
    expect(
      wireAdapter("executing", { title: "t", toolName: "bash_run", suspensionGate: true }).props
        .allowSessionApprove,
    ).toBe(true);
    // 仅 toolName（模型可控）不足以开启——防模型伪造 args 操纵 UI（评审 O1）
    expect(wireAdapter("executing", { title: "t", toolName: "bash_run" }).props.allowSessionApprove).toBe(false);
    expect(wireAdapter().props.allowSessionApprove).toBe(false);
  });

  it("硬底线卡不提供第三按钮（floor 标记 → allowSessionApprove=false）", () => {
    const { props } = wireAdapter("executing", {
      title: "t",
      toolName: "bash_run",
      suspensionGate: true,
      floor: "hard-floor",
    });
    expect(props.allowSessionApprove).toBe(false);
  });

  // ── 评审 C2 回归：作用域裁决必须只发一个事件（组件层，不经 registry 适配器）──
  it("onApproveSession 只发 approveSession，不发 approve（否则双请求 + 报错）", () => {
    const { api, events } = setup({ allowSessionApprove: true });
    api.onApproveSession();
    expect(events).toEqual([{ type: "approveSession" }]);
    expect(api.approvedScope.value).toBe("session");
    expect(api.result.value).toBe("approved");
  });

  it("普通批准只发 approve，approvedScope 保持 once", () => {
    const { api, events } = setup({ allowSessionApprove: true });
    api.onApprove();
    expect(events).toEqual([{ type: "approve" }]);
    expect(api.approvedScope.value).toBe("once");
  });

  it("未开启 allowSessionApprove 时 onApproveSession 不生效（硬底线卡无此入口）", () => {
    const { api, events } = setup({ allowSessionApprove: false });
    api.onApproveSession();
    expect(events).toEqual([]);
    expect(api.result.value).toBe(null);
  });

  it("onApproveSession → submit 信封携带 scope=session（服务端据此写会话白名单）", () => {
    const { props, envelopes } = wireAdapter("executing", {
      title: "t",
      toolName: "bash_run",
      suspensionGate: true,
    });
    props.onApproveSession();
    expect(envelopes).toEqual([
      {
        kind: "submit",
        values: { approved: true, scope: "session" },
        meta: { editedFields: [] },
      },
    ]);
  });
});
