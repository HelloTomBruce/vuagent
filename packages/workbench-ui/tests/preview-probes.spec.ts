// @vitest-environment happy-dom
/**
 * view-only 探针卡测试（验证纯展示组件的注册使用，local-first-interactions.md §6）：
 * 四种交互类型的本地裁决断言——交互后视图变化、**零 emit**（信封台账为 0 的
 * 组件级证据）、args 兜底形态（flat 直映 / {args} 嵌套）双形态可用。
 */
import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import {
  PreviewSliderCard,
  PreviewSegmentCard,
  PreviewToggleCard,
  PreviewSortCard,
} from "../src/PreviewProbes";


/** 零出口断言：emitted() 会记录原生 DOM 事件（input/click）——过滤原生事件后
 * 不应剩任何自定义组件事件（submit、update 分发、patch 等） */
function expectNoCustomEmits(wrapper: { emitted(): Record<string, unknown[]> | undefined }) {
  const custom = Object.keys(wrapper.emitted() ?? {}).filter((k) => !["input", "click", "keydown", "change"].includes(k));
  expect(custom).toEqual([]);
}

describe("PreviewSliderCard（滑块）", () => {
  it("flat props：拖滑块本地更新估算文案，零 emit", async () => {
    const wrapper = mount(PreviewSliderCard, {
      props: { title: "容量费用预估", unitPrice: 380, maxReplicas: 12, defaultReplicas: 3, currency: "¥" },
    });
    expect(wrapper.text()).toContain("3 副本");
    const input = wrapper.find("input[type='range']");
    (input.element as HTMLInputElement).value = "9";
    await input.trigger("input");
    expect(wrapper.text()).toContain("9 副本 × ¥380/月 ≈ ¥3,420/月");
    expectNoCustomEmits(wrapper);
  });

  it("嵌套 args 形态兜底：{ args: {...} } 与 flat 同效", () => {
    const nested = mount(PreviewSliderCard, {
      props: { args: { title: "嵌套形态", unitPrice: 100, defaultReplicas: 2 } },
    });
    expect(nested.text()).toContain("嵌套形态");
    expect(nested.text()).toContain("2 副本");
  });
});

describe("PreviewSegmentCard（分段切换）", () => {
  it("点选分段本地切换视图文案，零 emit", async () => {
    const wrapper = mount(PreviewSegmentCard, {
      props: {
        title: "指标视图切换",
        args: {
          variants: [
            { label: "QPS", detail: "峰值 1.2k" },
            { label: "错误率", detail: "0.3%" },
          ],
        },
      },
    });
    expect(wrapper.text()).toContain("QPS");
    const segment = wrapper.findComponent({ name: "VaSegmentedControl" });
    await segment.vm.$emit("update:modelValue", "1");
    expect(wrapper.text()).toContain("错误率");
    expectNoCustomEmits(wrapper);
    wrapper.unmount();
  });

  it("空 variants → 空视图提示（不崩）", () => {
    const wrapper = mount(PreviewSegmentCard, { props: { title: "空" } });
    expect(wrapper.text()).toContain("（无视图数据）");
    wrapper.unmount();
  });
});

describe("PreviewToggleCard（开关）", () => {
  it("点击翻转 ON/OFF 与文案，零 emit；defaultOn=false 初始关闭", async () => {
    const wrapper = mount(PreviewToggleCard, {
      props: { title: "效果预览开关", feature: "紧凑模式", defaultOn: false },
    });
    expect(wrapper.text()).toContain("紧凑模式：已关闭");
    await wrapper.find("[role='switch']").trigger("click");
    expect(wrapper.find("[role='switch']").attributes("aria-checked")).toBe("true");
    expect(wrapper.text()).toContain("已启用");
    expectNoCustomEmits(wrapper);
    wrapper.unmount();
  });
});

describe("PreviewSortCard（本地排序）", () => {
  it("↑↓ 本地重排，零 emit；顺序覆盖层模式（args 渐进到齐不丢重排）", async () => {
    const wrapper = mount(PreviewSortCard, {
      props: {
        title: "发布顺序预览",
        args: {
          items: [
            { id: "p1", label: "构建镜像" },
            { id: "p2", label: "推送仓库" },
            { id: "p3", label: "部署上线" },
          ],
        },
      },
    });
    // 第一行 ↓：构建镜像 换到第 2 位
    const downs = wrapper.findAll("button").filter((b) => b.text() === "↓");
    await downs[0].trigger("click");
    const labels = wrapper.findAll("span").map((s) => s.text()).filter((t) => !/^\d+\.$/.test(t));
    expect(labels).toEqual(["推送仓库", "构建镜像", "部署上线"]);
    expectNoCustomEmits(wrapper);
    wrapper.unmount();
  });

  it("空 items → 仅标题与说明（不崩）", () => {
    const wrapper = mount(PreviewSortCard, { props: { title: "空" } });
    expect(wrapper.text()).toContain("本地重排");
    wrapper.unmount();
  });
});
