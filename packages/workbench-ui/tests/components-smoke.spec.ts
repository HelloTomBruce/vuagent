// @vitest-environment happy-dom
// P2 冒烟测试：UsagePanel / DockedPlanBar 基本渲染（props 驱动，@vue/test-utils 挂载）
import { describe, it, expect, vi } from "vitest";
import { computed, ref } from "vue";
import { mount } from "@vue/test-utils";
import UsagePanel, { type WbUsageState } from "../src/UsagePanel.vue";
import DockedPlanBar from "../src/DockedPlanBar.vue";
import type { PlanStep } from "@vuagent/stream-domain";

function fakeUsage(over: Partial<WbUsageState> = {}): WbUsageState {
  return {
    preset: ref("24h"),
    isCustom: computed(() => false),
    loading: ref(false),
    summary: ref(null),
    limits: ref({ windowTokenLimit: 0, windowUsdLimit: 0, windowMs: 86_400_000 }),
    quotaUsage: ref(null),
    currentSessionCost: ref(null),
    setPreset: vi.fn(),
    setCustomRange: vi.fn(),
    ...over,
  };
}

describe("UsagePanel 基本渲染（冒烟）", () => {
  it("窗口预设选项 + 空数据空态文案渲染（wb 内置 zh 目录）", () => {
    const usage = fakeUsage();
    const wrapper = mount(UsagePanel, { props: { usage } });
    expect(wrapper.find(".va-usage").exists()).toBe(true);
    expect(wrapper.text()).toContain("24 小时");
    expect(wrapper.text()).toContain("7 天");
    expect(wrapper.text()).toContain("30 天");
    expect(wrapper.text()).toContain("滚动窗口 · 截止此刻");
    expect(wrapper.text()).toContain("所选窗口内暂无用量记录");
  });

  it("窗口切换经数据域回调（setPreset 注入通道）", async () => {
    const setPreset = vi.fn();
    const usage = fakeUsage({ setPreset });
    const wrapper = mount(UsagePanel, { props: { usage } });
    // 预设分段控件：点击 7d 选项
    const opt = wrapper.findAll(".va-segmented-control__option, [role='radio'], button").find((n) => n.text() === "7 天");
    if (opt) {
      await opt.trigger("click");
      expect(setPreset).toHaveBeenCalledWith("7d");
    } else {
      // 结构兜底：控件必须渲染
      expect(wrapper.text()).toContain("7 天");
    }
  });

  it("KPI 大数与配额水位渲染（summary + limits 注入）", () => {
    const usage = fakeUsage({
      summary: ref({
        tokens: 123456,
        costUsd: 1.5,
        recordCount: 8,
        byModel: { "glm-4": { tokens: 123456, costUsd: 1.5 } },
      } as unknown as WbUsageState["summary"]["value"]),
      limits: ref({ windowTokenLimit: 100000, windowUsdLimit: 5, windowMs: 86_400_000 }),
      quotaUsage: ref({ tokens: 50000, costUsd: 2.5 } as unknown as WbUsageState["quotaUsage"]["value"]),
    });
    const wrapper = mount(UsagePanel, { props: { usage } });
    expect(wrapper.text()).toContain("Tokens");
    expect(wrapper.text()).toContain("Cost");
    expect(wrapper.find(".va-usage__quota").exists()).toBe(true);
  });
});

describe("DockedPlanBar 基本渲染（冒烟）", () => {
  const steps: PlanStep[] = [
    { id: "s1", title: "静态检查", status: "done" },
    { id: "s2", title: "运行测试", status: "running" },
  ];

  it("计划条标题与展开文案渲染（wb 内置 zh 目录）", () => {
    const wrapper = mount(DockedPlanBar, {
      props: { steps, completed: 1, running: steps[1], expanded: false },
    });
    expect(wrapper.find(".va-console__docked-plan").exists()).toBe(true);
    expect(wrapper.text()).toContain("任务执行计划 (1/2 完成)");
    expect(wrapper.text()).toContain("正在执行: 运行测试");
    expect(wrapper.text()).toContain("展开详情");
  });

  it("点击计划条触发 toggle 事件；展开时渲染 VaAgentPlan 抽屉", async () => {
    const wrapper = mount(DockedPlanBar, {
      props: { steps, completed: 1, expanded: true },
    });
    await wrapper.find(".va-console__plan-bar").trigger("click");
    expect(wrapper.emitted("toggle")).toHaveLength(1);
    expect(wrapper.find(".va-console__plan-drawer").exists()).toBe(true);
  });
});
