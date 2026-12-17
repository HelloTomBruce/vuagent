// @vitest-environment happy-dom
/**
 * VaTerminalLog 折叠行为（对齐思考框语义）：完成即收起、error 保持展开、标题栏点击切换。
 * 注：断言走 style 属性而非 VTU isVisible()——后者在 happy-dom 下对 v-show 的
 * 内联 display:none 判定不可靠（实测 display:none 在场仍返回 true）。
 */
import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import VaTerminalLog from "../src/components/terminal-log/VaTerminalLog.vue";

const lines = ["$ echo hi", "hi"];

const bodyStyleOf = (wrapper: ReturnType<typeof mount>) =>
  wrapper.find(".va-term__body").attributes("style") ?? "";
const isCollapsed = (wrapper: ReturnType<typeof mount>) =>
  bodyStyleOf(wrapper).includes("display: none");

describe("VaTerminalLog · 折叠（collapsible）", () => {
  it("status=done：默认收起（正文不可见），标题栏点击展开", async () => {
    const wrapper = mount(VaTerminalLog, {
      props: { lines, collapsible: true, status: "done", title: "终端" },
    });
    const header = wrapper.find(".va-term__head");
    expect(header.attributes("aria-expanded")).toBe("false");
    expect(isCollapsed(wrapper)).toBe(true);

    await header.trigger("click");
    expect(header.attributes("aria-expanded")).toBe("true");
    expect(isCollapsed(wrapper)).toBe(false);

    await header.trigger("click");
    expect(isCollapsed(wrapper)).toBe(true);
  });

  it("status=error：保持展开且标题呈错误色标记", () => {
    const wrapper = mount(VaTerminalLog, {
      props: { lines: ["boom"], collapsible: true, status: "error" },
    });
    expect(wrapper.find(".va-term__head").attributes("aria-expanded")).toBe("true");
    expect(isCollapsed(wrapper)).toBe(false);
    expect(wrapper.find(".va-term--error").exists()).toBe(true);
  });

  it("status running→done 转换自动折叠（watch 驱动）", async () => {
    const wrapper = mount(VaTerminalLog, {
      props: { lines, collapsible: true, status: "running" },
    });
    expect(isCollapsed(wrapper)).toBe(false);
    await wrapper.setProps({ status: "done" });
    expect(isCollapsed(wrapper)).toBe(true);
  });

  it("非 collapsible：无折叠交互，正文恒可见——status=done 也不得藏内容（评审 Required 回归）", () => {
    const wrapper = mount(VaTerminalLog, { props: { lines, status: "done" } });
    expect(wrapper.find(".va-term__head").attributes("role")).toBeUndefined();
    expect(isCollapsed(wrapper)).toBe(false);
  });
});
