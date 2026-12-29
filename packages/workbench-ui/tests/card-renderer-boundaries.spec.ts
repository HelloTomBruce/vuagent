// @vitest-environment happy-dom
/**
 * CardRenderer 渲染边界矩阵（验证期补测：探索渲染边界，行为保持 pin 口径）。
 *
 * 覆盖既有 40 例未触达的分支：
 * - 数据边界：缺 toolName 的 form 卡（静默空白——留档观察）、steps 极端数量/长度；
 * - 注册表边界：注册条目缺 propAdapter → 误入 fallback 分支（留档观察）；
 * - 注入边界：onSubmitAction 未注入（O6 留档：可选 prop 静默失败的可观测形态）；
 * - 派生边界：approvalCountdown 过期钳制 / 状态短路 / 快照回退；
 * - 兼容边界：LEGACY_UI_CARD_MAP 其余三映射（tree/trajectory/metric）；
 * - 折叠矩阵：toolCardDefaultOpen × settings × turnStreaming × status。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mount, flushPromises, type VueWrapper } from "@vue/test-utils";
import { defineComponent, h } from "vue";
import {
  clearCardComponents,
  registerAgentComponent,
  unregisterAgentComponent,
  setupDefaultAgentRegistry,
  VaToolCallCard,
} from "@vuagent/ui";
import CardRenderer from "../src/CardRenderer.vue";
import type { ActionCard } from "@vuagent/stream-domain";

setupDefaultAgentRegistry();

const NoAdapterCard = defineComponent({
  name: "NoAdapterCard",
  setup: () => () => h("div", { class: "no-adapter-card" }, "raw"),
});

/** L2 挂起 form 卡工厂（与 custom-card-renderer.spec 同构） */
function formCard(toolName: string, formArgs: Record<string, unknown>, status = "pending"): ActionCard {
  return {
    id: `act-${toolName}`,
    type: "form",
    data: {
      actionId: `act-${toolName}`,
      toolName,
      interactionLevel: "L2",
      formArgs,
      status,
    } as ActionCard["data"],
  };
}

describe("CardRenderer 渲染边界（验证期补测）", () => {
  beforeEach(() => {
    clearCardComponents();
  });

  afterEach(() => {
    unregisterAgentComponent("ui_no_adapter_probe");
  });

  it("边界：type=form 但 toolName 为空（无 L2/L3 条目命中）→ 不渲染任何分支、不崩（留档观察：静默空白卡）", () => {
    const card = formCard("", { title: "孤儿表单" });
    const wrapper = mount(CardRenderer, { props: { card } });
    expect(wrapper.find(".va-form").exists()).toBe(false);
    expect(wrapper.find(".va-custom-card-fallback").exists()).toBe(false);
    // 容器本身仍在（不留布局洞）
    expect(wrapper.find(".va-console__card-item").exists()).toBe(true);
    wrapper.unmount();
  });

  it("边界：注册条目缺 propAdapter（agent registry 直注）→ 误入 fallback「未知组件」分支（留档观察：注册面契约缺口）", () => {
    // registerCardComponent 会合成 passthrough propAdapter（永远不缺）——只有
    // registerAgentComponent 直注才可能产生「有组件、无 adapter」的条目，
    // 该形态在 CardRenderer 走 fallback 分支（现状行为 pin）
    registerAgentComponent("ui_no_adapter_probe", { component: NoAdapterCard });
    const card: ActionCard = {
      id: "ui-no-adapter",
      type: "ui",
      data: { component: "ui_no_adapter_probe", props: { raw: true } },
    };
    const wrapper = mount(CardRenderer, { props: { card } });
    // 条目已在注册表（getAgentComponent 命中）但 propAdapter 缺失 → uiAdaptedProps undefined
    // → 走 fallback 分支：组件明明已注册却提示「未知组件」（现状行为 pin）
    expect(wrapper.find(".no-adapter-card").exists()).toBe(false);
    expect(wrapper.find(".va-custom-card-fallback").exists()).toBe(true);
    expect(wrapper.text()).toContain("ui_no_adapter_probe");
    wrapper.unmount();
  });

  it("留档 O6 验证：onSubmitAction 未注入时提交不崩、卡片保持 pending（toaster 失败提示可观测）", async () => {
    const card = formCard("ui_option_picker", {
      title: "选择",
      options: [{ id: "a", label: "A" }],
    });
    const wrapper = mount(CardRenderer, { props: { card } });
    const picker = wrapper.findComponent('[data-testid="va-option-picker"]') as unknown as VueWrapper<any>;
    picker.vm.$emit("submit", ["a"]);
    await flushPromises();
    // 静默失败的可观测形态：不崩、无 ok 结果 → 卡不收敛，状态保持 pending
    expect(card.data.status).toBe("pending");
    wrapper.unmount();
  });

  it("approvalCountdown 边界：expiresAt 已过期钳制为 1（不出现 0/负数倒计时）", () => {
    const card: ActionCard = {
      id: "appr-expired",
      type: "approval",
      data: {
        title: "高危操作",
        toolName: "bash_run",
        status: "pending",
        expiresAt: Date.now() - 60_000, // 一分钟前：早该超时
      } as ActionCard["data"],
    };
    const wrapper = mount(CardRenderer, { props: { card } });
    const approval = wrapper.findComponent({ name: "VaApprovalCard" });
    expect(approval.props("countdown")).toBe(1);
    wrapper.unmount();
  });

  it("approvalCountdown 边界：无 expiresAt 回退 expiresInSec 快照；已决策卡不计时（undefined）", () => {
    const pending: ActionCard = {
      id: "appr-snap",
      type: "approval",
      data: { title: "t", toolName: "bash_run", status: "pending", expiresInSec: 42 } as ActionCard["data"],
    };
    const w1 = mount(CardRenderer, { props: { card: pending } });
    expect(w1.findComponent({ name: "VaApprovalCard" }).props("countdown")).toBe(42);
    w1.unmount();

    const decided: ActionCard = {
      id: "appr-done",
      type: "approval",
      data: { title: "t", toolName: "bash_run", status: "approved", expiresInSec: 42 } as ActionCard["data"],
    };
    const w2 = mount(CardRenderer, { props: { card: decided } });
    expect(w2.findComponent({ name: "VaApprovalCard" }).props("countdown")).toBeUndefined();
    w2.unmount();
  });

  it.each(["tree", "trajectory", "metric"] as const)(
    "legacy 只读映射补全：%s 卡经 LEGACY_UI_CARD_MAP 走注册表渲染",
    (legacyType) => {
      const data: Record<string, unknown> =
        legacyType === "tree"
          ? {
              title: "目录树",
              tree: [
                { path: "src", type: "dir", children: [{ path: "src/index.ts", type: "file" }] },
              ],
              defaultExpandDepth: 1,
            }
          : legacyType === "trajectory"
            ? { events: [{ title: "步骤", detail: "d" }], ledgerMaxHeight: 120 }
            : { title: "指标", series: [{ label: "cpu", value: 1 }] };
      const card = { id: `legacy-${legacyType}`, type: legacyType, data } as unknown as ActionCard;
      const wrapper = mount(CardRenderer, { props: { card } });
      // 命中注册表（非 fallback）：映射后的组件已挂载
      expect(wrapper.find(".va-custom-card-fallback").exists()).toBe(false);
      expect(wrapper.element.innerHTML.length).toBeGreaterThan(0);
      wrapper.unmount();
    }
  );

  it("折叠矩阵：autoCollapseToolCards 开 + turnStreaming → executing 展开、done 收起；off → 仅 streaming 展开", () => {
    const mk = (status: string, turnStreaming?: boolean, autoCollapse = true) => {
      const card: ActionCard = {
        id: `tc-${status}-${String(turnStreaming)}`,
        type: "toolcall",
        data: { toolName: "bash_run", status, args: {} },
      };
      const w = mount(CardRenderer, {
        props: {
          card,
          turnStreaming,
          settings: {
            autoCollapseThought: true,
            autoCollapseToolCards: autoCollapse,
            showApprovals: true,
            showEnvoys: true,
            showFileTree: true,
            showUsage: true,
            showGit: true,
            showTerminal: true,
            desktopNotifications: false,
          },
        },
      });
      const open = w.findComponent(VaToolCallCard).props("defaultOpen");
      w.unmount();
      return open;
    };
    // on：跟随 turnStreaming（完成即收起）
    expect(mk("executing", true)).toBe(true);
    expect(mk("executing", false)).toBe(false);
    expect(mk("done", true)).toBe(true);
    // on：error 恒展开兜底由 open-on-error 承担，defaultOpen false
    expect(mk("error", true)).toBe(false);
    // off：仅原生命令流式态展开（历史 done 卡收起）
    expect(mk("streaming", false, false)).toBe(true);
    expect(mk("done", false, false)).toBe(false);
  });

  it("极端数据：100 步协作计划 + 超长标题渲染完整、无抛错（键唯一由 :key=s.id 保证）", () => {
    const longTitle = "超".repeat(500);
    const steps = Array.from({ length: 100 }, (_, i) => ({
      id: `s-${i}`,
      title: i === 0 ? longTitle : `步骤 ${i}`,
      status: "pending",
    }));
    const card: ActionCard = {
      id: "act-plan-100",
      type: "form",
      data: {
        actionId: "act-plan-100",
        toolName: "ui_agent_plan",
        interactionLevel: "L3",
        formArgs: { title: longTitle, steps, collaborative: true, editable: true },
        status: "pending",
      } as ActionCard["data"],
    };
    const wrapper = mount(CardRenderer, { props: { card, onSubmitAction: vi.fn() } });
    expect(wrapper.findAll(".va-plan__item")).toHaveLength(100);
    expect(wrapper.text()).toContain(longTitle);
    wrapper.unmount();
  });
});
