// @vitest-environment happy-dom
/**
 * DockedPlanBar 渲染边界矩阵（验证期补测）：空计划 / 全完成 / 超长标题 /
 * 折叠初态。组件是纯展示包装（VaAgentPlan 只读 + toggle 事件），边界断言
 * 以「透传不加工、文案参数正确」为主。
 */
import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import DockedPlanBar from "../src/DockedPlanBar.vue";
import type { PlanStep } from "@vuagent/stream-domain";

function mkSteps(n: number, title = (i: number) => `步骤 ${i + 1}`): PlanStep[] {
  return Array.from({ length: n }, (_, i) => ({ id: `s-${i}`, title: title(i) }) as PlanStep);
}

function mountBar(steps: PlanStep[], completed: number, expanded: boolean, running?: PlanStep) {
  return mount(DockedPlanBar, { props: { steps, completed, expanded, running } });
}

describe("DockedPlanBar 渲染边界（验证期补测）", () => {
  it("空计划（0 步 0 完成）→ 标题 0/0、无 running chip、不崩", () => {
    const wrapper = mountBar([], 0, false);
    expect(wrapper.find(".va-console__plan-title").text()).toContain("0/0");
    expect(wrapper.find(".va-console__plan-active-chip").exists()).toBe(false);
    wrapper.unmount();
  });

  it("running chip：渲染进行中步骤标题与加载图标", () => {
    const steps = mkSteps(3);
    const wrapper = mountBar(steps, 1, false, steps[1]);
    const chip = wrapper.find(".va-console__plan-active-chip");
    expect(chip.exists()).toBe(true);
    expect(chip.text()).toContain(steps[1].title);
    expect(wrapper.find(".va-console__spin").exists()).toBe(true);
    wrapper.unmount();
  });

  it("全完成（completed = steps.length）→ 计数如实渲染", () => {
    const steps = mkSteps(4);
    const wrapper = mountBar(steps, 4, false);
    expect(wrapper.find(".va-console__plan-title").text()).toContain("4/4");
    wrapper.unmount();
  });

  it("折叠初态（expanded=false）→ 抽屉与 VaAgentPlan 不挂载；文案为「展开」", () => {
    const wrapper = mountBar(mkSteps(2), 0, false);
    expect(wrapper.find(".va-console__plan-drawer").exists()).toBe(false);
    expect(wrapper.findComponent({ name: "VaAgentPlan" }).exists()).toBe(false);
    expect(wrapper.find(".va-console__plan-toggle-label").text()).toContain("展开");
    wrapper.unmount();
  });

  it("超长标题（500 字符）→ 完整透传给 running chip（截断交由 CSS，结构不丢数据）", () => {
    const long = "长".repeat(500);
    const steps: PlanStep[] = [{ id: "s1", title: long }];
    const wrapper = mountBar(steps, 0, false, steps[0]);
    expect(wrapper.find(".va-console__plan-active-chip").text()).toContain(long);
    wrapper.unmount();
  });
});
