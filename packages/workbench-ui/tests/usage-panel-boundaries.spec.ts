// @vitest-environment happy-dom
/**
 * UsagePanel 渲染边界矩阵（验证期补测）：数值/配额/窗口/加载态四族边界。
 * 数据域（WbUsageState）全部经 ref 注入——boundary 用例直接操控 ref 值。
 */
import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import { ref } from "vue";
import { VaUsageMeter } from "@vuagent/ui";
import type { FinopsLimits, FinopsSummary } from "@vuagent/stream-domain";
import UsagePanel, { type WbUsageState, type WbSessionCost, type WbUsageWindowPreset } from "../src/UsagePanel.vue";

/** 数据域工厂：全零缺省（无配额、无会话成本、非加载），用例按需覆写 */
function makeUsage(over: {
  preset?: WbUsageWindowPreset;
  isCustom?: boolean;
  loading?: boolean;
  summary?: Partial<FinopsSummary> | null;
  limits?: Partial<FinopsLimits>;
  quotaUsage?: FinopsSummary | null;
  currentSessionCost?: WbSessionCost | null;
} = {}): WbUsageState {
  // 显式 null 直通（{...null} 展开会静默变 {} 空对象——加载态判定依赖真 null）
  const summary = ref(
    over.summary === undefined
      ? ({ tokens: 0, costUsd: 0, recordCount: 0, byModel: {} } as FinopsSummary)
      : over.summary === null
        ? null
        : ({ ...over.summary } as FinopsSummary)
  );
  const limits = ref({ windowMs: 86_400_000, windowTokenLimit: 0, windowUsdLimit: 0, ...over.limits } as FinopsLimits);
  const quotaUsage = ref(over.quotaUsage === undefined ? null : over.quotaUsage);
  return {
    preset: ref(over.preset ?? "24h"),
    isCustom: ref(over.isCustom ?? false),
    loading: ref(over.loading ?? false),
    summary,
    limits,
    quotaUsage,
    currentSessionCost: ref(over.currentSessionCost ?? null),
    setPreset: () => {},
    setCustomRange: () => {},
  };
}

function mountPanel(usage: WbUsageState, locale?: string) {
  return mount(UsagePanel, { props: locale ? { usage, locale } : { usage } });
}

describe("UsagePanel 渲染边界（验证期补测）", () => {
  it("窗口边界：humanWindow 三段换算——分钟 / 小时（恰 1h 落小时段）/ 天", () => {
    const minute = mountPanel(makeUsage({ limits: { windowMs: 30 * 60_000, windowTokenLimit: 100 } }));
    expect(minute.text()).toContain("30 分钟");
    minute.unmount();

    const exactHour = mountPanel(makeUsage({ limits: { windowMs: 3_600_000, windowTokenLimit: 100 } }));
    expect(exactHour.text()).toContain("1 小时");
    exactHour.unmount();

    const day = mountPanel(makeUsage({ limits: { windowMs: 86_400_000, windowTokenLimit: 100 } }));
    expect(day.text()).toContain("1 天");
    day.unmount();
  });

  it("双配额 limit=0（不限额）→ 水位条不渲染、显示无配额提示", () => {
    const wrapper = mountPanel(makeUsage());
    expect(wrapper.findComponent(VaUsageMeter).exists()).toBe(false);
    expect(wrapper.text()).toContain("未设配额");
    wrapper.unmount();
  });

  it("limit>0 且 quotaUsage=null → 水位以 used=0 渲染（准入口径缺数据不炸）", () => {
    const wrapper = mountPanel(makeUsage({ limits: { windowTokenLimit: 100_000 } }));
    const meter = wrapper.findComponent(VaUsageMeter);
    expect(meter.exists()).toBe(true);
    expect(meter.props("limit")).toBe(100_000);
    expect((meter.props("segments") as Array<{ used: number }>)[0].used).toBe(0);
    wrapper.unmount();
  });

  it("超限 used>limit → 照常透传水位组件（超限呈现是 meter 职责，面板不拦）", () => {
    const wrapper = mountPanel(
      makeUsage({
        limits: { windowTokenLimit: 100 },
        quotaUsage: { tokens: 137, costUsd: 0, recordCount: 9, byModel: {}, windowMs: 86_400_000 },
      })
    );
    const meter = wrapper.findComponent(VaUsageMeter);
    expect((meter.props("segments") as Array<{ used: number }>)[0].used).toBe(137);
    expect(meter.props("limit")).toBe(100);
    wrapper.unmount();
  });

  it("当前会话成本边界：costUsd=0 隐藏（不误导 0 美元）；>0 显示且含 token 计数", () => {
    const zero = mountPanel(makeUsage({ currentSessionCost: { tokens: 500, costUsd: 0, recordCount: 3 } }));
    expect(zero.find(".va-usage__session-cost").exists()).toBe(false);
    zero.unmount();

    const paid = mountPanel(makeUsage({ currentSessionCost: { tokens: 500, costUsd: 0.0123, recordCount: 3 } }));
    const line = paid.find(".va-usage__session-cost").text();
    expect(line).toContain("500");
    expect(line).toContain("0.0123");
    paid.unmount();
  });

  it("加载态边界：loading=true 且无 summary → 骨架（aria 标注）且 KPI 不渲染", () => {
    const wrapper = mountPanel(makeUsage({ loading: true, summary: null }));
    expect(wrapper.find(".va-usage__loading").attributes("aria-label")).toBeTruthy();
    expect(wrapper.find(".va-usage__kpis").exists()).toBe(false);
    wrapper.unmount();
  });

  it("加载态边界：loading=true 但 summary 已到 → 跳过骨架直接渲染 KPI（首屏数据竞态）", () => {
    const wrapper = mountPanel(
      makeUsage({ loading: true, summary: { tokens: 42, costUsd: 0.5, recordCount: 2, byModel: {}, windowMs: 86_400_000 } })
    );
    expect(wrapper.find(".va-usage__loading").exists()).toBe(false);
    expect(wrapper.find(".va-usage__kpis").exists()).toBe(true);
    wrapper.unmount();
  });

  it("summary=null 且非加载 → KPI 以 0 值渲染（不白屏）", () => {
    const wrapper = mountPanel(makeUsage({ summary: null }));
    expect(wrapper.find(".va-usage__kpis").exists()).toBe(true);
    wrapper.unmount();
  });

  it("byModel 边界：多模型按成本降序、4 位小数防浮点尾差；空 byModel → 空态文案", () => {
    const ranked = mountPanel(
      makeUsage({
        summary: {
          tokens: 10,
          costUsd: 3,
          recordCount: 3,
          windowMs: 86_400_000,
          byModel: {
            cheap: { tokens: 1, costUsd: 0.10000001, recordCount: 1 },
            dear: { tokens: 1, costUsd: 2.5, recordCount: 1 },
            mid: { tokens: 1, costUsd: 1, recordCount: 1 },
          },
        },
      })
    );
    const items = ranked.findComponent({ name: "VaBreakdownChart" }).props("items") as Array<{ label: string; value: number }>;
    expect(items.map((i) => i.label)).toEqual(["dear", "mid", "cheap"]);
    expect(items[2].value).toBe(0.1);
    ranked.unmount();

    const empty = mountPanel(makeUsage({ summary: { tokens: 0, costUsd: 0, recordCount: 0, byModel: {}, windowMs: 86_400_000 } }));
    expect(empty.find(".va-console__rtab-empty").exists()).toBe(true);
    empty.unmount();
  });

  it("recordCount 边界：0 不出计数段、2 出复数文案（1 单数已有用例）", () => {
    const zero = mountPanel(makeUsage({ summary: { tokens: 1, costUsd: 0, recordCount: 0, byModel: {}, windowMs: 86_400_000 } }));
    expect(zero.find(".va-usage__hint").text()).not.toContain("轮");
    zero.unmount();

    const two = mountPanel(makeUsage({ summary: { tokens: 1, costUsd: 0, recordCount: 2, byModel: {}, windowMs: 86_400_000 } }));
    expect(two.find(".va-usage__hint").text()).toContain("2 轮");
    two.unmount();
  });
});
