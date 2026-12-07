// @vitest-environment happy-dom
/**
 * VaTerminalLog 滚动容器接线（v0.14：自写贴底逻辑收敛到 VaScrollFollow）。
 *
 * 回归目标：
 * - 终端 body 即滚动跟随容器（class / role / tabindex / aria 透传）；
 * - maxHeight → --scroll 标记 + 内联 max-height；
 * - 行渲染与行号/复制按钮不受容器化影响；
 * - autoScroll=false（纯容器）不报错。
 */
import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import VaTerminalLog from "../src/components/terminal-log/VaTerminalLog.vue";

const lines = ["$ pnpm test", "✓ 726 passed", "\u001b[31m✗ 0 failed\u001b[0m"];

describe("VaTerminalLog × VaScrollFollow", () => {
  it("body 即滚动跟随容器：类名/role/tabindex/aria 落在同一节点", () => {
    const wrapper = mount(VaTerminalLog, { props: { lines, title: "bash" } });
    const body = wrapper.find(".va-term__body");
    expect(body.exists()).toBe(true);
    expect(body.classes()).toContain("va-scroll-follow");
    expect(body.attributes("role")).toBe("log");
    expect(body.attributes("tabindex")).toBe("0");
    expect(body.attributes("aria-label")).toBe("bash输出");
    expect(body.find(".va-scroll-follow__content").exists()).toBe(true);
  });

  it("maxHeight：--scroll 标记 + 内联 max-height（容器接管滚动）", () => {
    const wrapper = mount(VaTerminalLog, { props: { lines, maxHeight: 200 } });
    const body = wrapper.find(".va-term__body");
    expect(body.classes()).toContain("va-term__body--scroll");
    expect((body.element as HTMLElement).style.maxHeight).toBe("200px");
  });

  it("行渲染不受容器化影响（行数 + 行号）", () => {
    const wrapper = mount(VaTerminalLog, { props: { lines, showLineNumbers: true } });
    expect(wrapper.findAll(".va-term__row")).toHaveLength(3);
    expect(wrapper.findAll(".va-term__no")).toHaveLength(3);
  });

  it("autoScroll=false：纯容器（仍可渲染，不主动跟随）", () => {
    const wrapper = mount(VaTerminalLog, { props: { lines, autoScroll: false } });
    expect(wrapper.find(".va-term__body").exists()).toBe(true);
    expect(wrapper.findAll(".va-term__row")).toHaveLength(3);
  });
});
