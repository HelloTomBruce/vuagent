// @vitest-environment happy-dom
/**
 * VaCodeDiff 上下文展开/折叠回归（unified 布局）：
 * - 头部「全部展开 / 折叠上下文」开关必须实时生效
 *   （回归：context 此前只读 defaultExpandAll prop，运行时切换渲染无反应）；
 * - 单个「⋯ 展开隐藏的 N 行」按钮独立生效；
 * - defaultExpandAll prop 初始即全展开。
 */
import { describe, expect, it } from "vitest";
import { mount } from "@vue/test-utils";
import VaCodeDiff from "../src/components/code-diff/VaCodeDiff.vue";

/** 30 行相同行 + 中间一处变更：默认 context=3 时必然产生折叠段 */
const OLD = Array.from({ length: 30 }, (_, i) => `line-${i + 1}`).join("\n");
const NEW = OLD.replace("line-15", "line-15-CHANGED");

describe("VaCodeDiff 上下文展开/折叠", () => {
  it("默认折叠：有折叠段，行数少于全量", () => {
    const w = mount(VaCodeDiff, { props: { oldText: OLD, newText: NEW } });
    expect(w.find(".va-cdiff__expand").exists()).toBe(true);
    const collapsed = w.findAll(".va-cdiff__row").length;
    // 全量 31 行（30 相同 + 1 变更），折叠后必然少于全量
    expect(collapsed).toBeLessThan(31);
    w.unmount();
  });

  it("头部开关：点「全部展开」全量渲染且文案翻转，再点「折叠上下文」恢复折叠", async () => {
    const w = mount(VaCodeDiff, { props: { oldText: OLD, newText: NEW } });
    const collapsedCount = w.findAll(".va-cdiff__row").length;

    const toggle = w.find('button[aria-pressed]');
    expect(toggle.text()).toBe("全部展开");
    await toggle.trigger("click");

    expect(w.find('button[aria-pressed]').text()).toBe("折叠上下文");
    expect(w.find(".va-cdiff__expand").exists()).toBe(false); // 折叠段消失
    expect(w.findAll(".va-cdiff__row").length).toBe(31); // 全量行
    expect(w.findAll(".va-cdiff__row").length).toBeGreaterThan(collapsedCount);

    await w.find('button[aria-pressed]').trigger("click");
    expect(w.find('button[aria-pressed]').text()).toBe("全部展开");
    expect(w.find(".va-cdiff__expand").exists()).toBe(true); // 折叠段恢复
    expect(w.findAll(".va-cdiff__row").length).toBe(collapsedCount);
    w.unmount();
  });

  it("单个折叠段「⋯ 展开隐藏的 N 行」按钮独立生效", async () => {
    const w = mount(VaCodeDiff, { props: { oldText: OLD, newText: NEW } });
    const before = w.findAll(".va-cdiff__row").length;
    const expanderCount = w.findAll(".va-cdiff__expand").length;
    expect(expanderCount).toBeGreaterThan(0);

    await w.findAll(".va-cdiff__expand")[0].trigger("click");
    // 至少一段展开：行数增加，且（单变更场景）折叠段数量减一
    expect(w.findAll(".va-cdiff__row").length).toBeGreaterThan(before);
    expect(w.findAll(".va-cdiff__expand").length).toBe(expanderCount - 1);
    w.unmount();
  });

  it("defaultExpandAll prop：初始即全展开、无折叠段", () => {
    const w = mount(VaCodeDiff, {
      props: { oldText: OLD, newText: NEW, defaultExpandAll: true },
    });
    expect(w.find(".va-cdiff__expand").exists()).toBe(false);
    expect(w.findAll(".va-cdiff__row").length).toBe(31);
    expect(w.find('button[aria-pressed]').text()).toBe("折叠上下文");
    w.unmount();
  });
});
