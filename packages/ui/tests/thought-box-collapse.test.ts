// @vitest-environment happy-dom
/**
 * 过程折叠交互回归（用户反馈三问题）：
 * 1. 摘要条展开 → 手动折叠思考框 → 再点「展开」必须能再次展开（折叠↔展开往返）
 * 2. 摘要条 ⇄ 详细框形态切换的双向通路
 */
import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import VaThoughtBox from "../src/components/thought-box/VaThoughtBox.vue";

function mountBox(props: Record<string, unknown> = {}) {
  return mount(VaThoughtBox, {
    props: { thought: "思考内容", expanded: false, duration: 3, toolCount: 2, ...props },
  });
}

describe("VaThoughtBox · 折叠往返", () => {
  it("collapsed 态：点「展开」按钮 → emit update:expanded=true", async () => {
    const wrapper = mountBox({ expanded: false });
    expect(wrapper.find(".va-thought-box--open").exists()).toBe(false);
    const btn = wrapper.find(".va-thought-box__btn");
    expect((btn.text() || "").trim()).toBeTruthy();
    await btn.trigger("click");
    expect(wrapper.emitted("update:expanded")?.[0]).toEqual([true]);
  });

  it("expanded 态：点「折叠」按钮 → emit update:expanded=false；再点展开回到 true（往返）", async () => {
    const wrapper = mountBox({ expanded: true });
    await wrapper.find(".va-thought-box__btn").trigger("click");
    expect(wrapper.emitted("update:expanded")?.[0]).toEqual([false]);
    // 模拟宿主回写 props
    await wrapper.setProps({ expanded: false });
    await wrapper.find(".va-thought-box__btn").trigger("click");
    expect(wrapper.emitted("update:expanded")?.[1]).toEqual([true]);
  });

  it("summary 态：点击摘要条 → update:summary-mode=false + update:expanded=true", async () => {
    const wrapper = mountBox({ expanded: false, summaryMode: true });
    await wrapper.find(".va-thought-box__summary").trigger("click");
    expect(wrapper.emitted("update:summaryMode")?.[0]).toEqual([false]);
    expect(wrapper.emitted("update:expanded")?.[0]).toEqual([true]);
  });

  it("折叠态 body 不可见（grid 0fr + visibility hidden）；展开后可见", async () => {
    const wrapper = mountBox({ expanded: false });
    const body = wrapper.find(".va-thought-box__body");
    expect(getComputedStyle(body.element).visibility === "hidden" || body.element.hasAttribute("inert")).toBe(true);
    await wrapper.setProps({ expanded: true });
    expect(wrapper.find(".va-thought-box--open").exists()).toBe(true);
  });
});
