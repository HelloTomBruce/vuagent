// @vitest-environment happy-dom
/**
 * VaCodeDiff 渲染行预算（长会话性能预算）：
 * fs_edit 单卡可达数千行（del+add 双份 + 词级 segment），全量挂载数万 DOM 节点
 * 会让长会话消息流卡顿。超预算时只挂载前 N 行（跳过词级配对），
 * 底部按钮按需展开全部；源文本变化时复位到预览态。
 */
import { describe, expect, it } from "vitest";
import { mount } from "@vue/test-utils";
import VaCodeDiff from "../src/components/code-diff/VaCodeDiff.vue";

/** 生成 200 行全变更文本（每行都不同 → 400 行 del+add） */
const OLD = Array.from({ length: 200 }, (_, i) => `old-${i}`).join("\n");
const NEW = Array.from({ length: 200 }, (_, i) => `new-${i}`).join("\n");

describe("VaCodeDiff 渲染行预算", () => {
  it("超出预算时只挂载前 N 行并显示折叠提示", async () => {
    const w = mount(VaCodeDiff, {
      props: { oldText: OLD, newText: NEW, defaultExpandAll: true, maxRenderRows: 100 },
    });
    const rows = w.findAll(".va-cdiff__row").length;
    // 100 行预算内（groupHunks 不因折叠再减少：全变更无 context 段）
    expect(rows).toBeLessThanOrEqual(100);
    expect(rows).toBeGreaterThan(0);
    expect(w.find(".va-cdiff__capped").exists()).toBe(true);
    expect(w.text()).toContain("点击展开全部");
    w.unmount();
  });

  it("点击「点击展开全部」挂载剩余行", async () => {
    const w = mount(VaCodeDiff, {
      props: { oldText: OLD, newText: NEW, defaultExpandAll: true, maxRenderRows: 100 },
    });
    const capped = w.findAll(".va-cdiff__row").length;
    await w.find(".va-cdiff__capped button").trigger("click");
    const full = w.findAll(".va-cdiff__row").length;
    expect(full).toBeGreaterThan(capped);
    expect(w.find(".va-cdiff__capped").exists()).toBe(false);
    w.unmount();
  });

  it("预算内（小 diff）不裁剪、不显示折叠提示", () => {
    const w = mount(VaCodeDiff, { props: { oldText: "a\nb", newText: "a\nc" } });
    expect(w.find(".va-cdiff__capped").exists()).toBe(false);
    w.unmount();
  });

  it("源文本变化时复位到预览态（不再全量展开）", async () => {
    const w = mount(VaCodeDiff, {
      props: { oldText: OLD, newText: NEW, defaultExpandAll: true, maxRenderRows: 100 },
    });
    await w.find(".va-cdiff__capped button").trigger("click");
    expect(w.find(".va-cdiff__capped").exists()).toBe(false);
    await w.setProps({ newText: `${NEW}\nnew-extra` });
    expect(w.find(".va-cdiff__capped").exists()).toBe(true);
    w.unmount();
  });
});
