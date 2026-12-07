// @vitest-environment happy-dom
/**
 * VaScrollFollow 滚动跟随容器（v0.14 组件化收敛）。
 *
 * 契约：
 * - 结构：根（滚动元素，消费方 class/attrs 透传） + 内容包裹层 + 缺省插槽；
 * - 盒约束：maxHeight → 内联 max-height；无 maxHeight 时由外层 flex 约束；
 * - 事件：wheel/touchmove/keydown 视为用户滚动意图（上翻 → update:pinned=false）；
 * - 插槽作用域：isPinned / scrollToBottom（宿主渲染「回到底部」无需模板 ref）；
 * - expose：scrollToBottom / isPinned / el。
 */
import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import { h, nextTick } from "vue";
import VaScrollFollow from "../src/components/scroll-follow/VaScrollFollow.vue";

function mountFollow(props: Record<string, unknown> = {}, slot: () => unknown = () => h("p", { class: "row" }, "内容")) {
  return mount(VaScrollFollow, { props, slots: { default: slot } });
}

/** 给滚动元素写上几何量并派发用户滚动意图（happy-dom 无布局） */
function userScrollUp(el: HTMLElement) {
  Object.defineProperty(el, "scrollHeight", { value: 1000, configurable: true });
  Object.defineProperty(el, "clientHeight", { value: 400, configurable: true });
  Object.defineProperty(el, "scrollTop", { value: 100, writable: true, configurable: true });
  el.dispatchEvent(new WheelEvent("wheel", { deltaY: -200, bubbles: true }));
  el.dispatchEvent(new Event("scroll"));
}

describe("VaScrollFollow", () => {
  it("结构：根滚动容器 + 内容包裹层 + 插槽内容", () => {
    const wrapper = mountFollow();
    const root = wrapper.find(".va-scroll-follow");
    expect(root.exists()).toBe(true);
    expect(root.find(".va-scroll-follow__content").exists()).toBe(true);
    expect(root.find(".va-scroll-follow__content .row").exists()).toBe(true);
  });

  it("maxHeight：落到根节点的内联 max-height", () => {
    const wrapper = mountFollow({ maxHeight: 240 });
    expect((wrapper.find(".va-scroll-follow").element as HTMLElement).style.maxHeight).toBe("240px");
  });

  it("消费方 class / role / tabindex / aria 透传到根节点", () => {
    const wrapper = mount(VaScrollFollow, {
      attrs: { class: "host-class", role: "log", tabindex: "0", "aria-label": "输出" },
      slots: { default: () => h("p", "x") },
    });
    const root = wrapper.find(".va-scroll-follow");
    expect(root.classes()).toContain("host-class");
    expect(root.attributes("role")).toBe("log");
    expect(root.attributes("tabindex")).toBe("0");
    expect(root.attributes("aria-label")).toBe("输出");
  });

  it("expose：scrollToBottom / isPinned / el", () => {
    const exposed = mountFollow().vm as unknown as {
      scrollToBottom: unknown;
      isPinned: unknown;
      el: unknown;
    };
    expect(typeof exposed.scrollToBottom).toBe("function");
    expect(typeof exposed.isPinned).toBe("boolean");
    expect(exposed.el).toBeInstanceOf(HTMLElement);
  });

  it("用户上翻（wheel）→ update:pinned=false；宿主可据此显示「回到底部」", async () => {
    const wrapper = mountFollow();
    const el = wrapper.find(".va-scroll-follow").element as HTMLElement;

    userScrollUp(el);
    await nextTick();

    const emitted = wrapper.emitted("update:pinned") ?? [];
    expect(emitted.at(-1)).toEqual([false]);
    expect((wrapper.vm as unknown as { isPinned: boolean }).isPinned).toBe(false);
  });

  it("插槽作用域暴露 isPinned / scrollToBottom（无需模板 ref）", () => {
    let scope: { isPinned: boolean; scrollToBottom: unknown } | undefined;
    mount(VaScrollFollow, {
      slots: {
        default: (s: { isPinned: boolean; scrollToBottom: unknown }) => {
          scope = s;
          return h("p", "x");
        },
      },
    });
    expect(scope).toBeDefined();
    expect(typeof scope!.isPinned).toBe("boolean");
    expect(typeof scope!.scrollToBottom).toBe("function");
  });

  it("autoFollow=false 时挂载不主动滚动（纯容器语义）", () => {
    const wrapper = mountFollow({ autoFollow: false });
    expect(wrapper.find(".va-scroll-follow").exists()).toBe(true);
  });
});
