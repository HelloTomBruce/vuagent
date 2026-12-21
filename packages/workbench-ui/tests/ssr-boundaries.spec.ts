// @vitest-environment node
/**
 * workbench-ui SSR 渲染边界（验证期补测，新类型）：组件在无 window 环境的
 * renderToString 冒烟——宿主若做 SSR/预渲染不炸、关键结构进 HTML、无 Vue 警告。
 * 对齐 @vuagent/ui 的 *.ssr.test.ts 先例（createSSRApp + warnHandler）。
 */
import { describe, expect, it } from "vitest";
import { createSSRApp, h } from "vue";
import { renderToString } from "@vue/server-renderer";
import { CardRenderer, DockedPlanBar, UsagePanel } from "../src";
import type { ActionCard } from "@vuagent/stream-domain";

async function ssr(component: Parameters<typeof h>[0], props: Record<string, unknown>) {
  const warn: string[] = [];
  const app = createSSRApp({ render: () => h(component as never, props) });
  app.config.warnHandler = (msg) => warn.push(msg);
  const html = await renderToString(app);
  return { html, warn };
}

const pendingPlanCard: ActionCard = {
  id: "act-ssr-plan",
  type: "form",
  data: {
    actionId: "act-ssr-plan",
    toolName: "ui_agent_plan",
    interactionLevel: "L3",
    formArgs: {
      title: "SSR 计划",
      steps: [{ id: "s1", title: "构建镜像", status: "pending" }],
      collaborative: true,
      editable: true,
    },
    status: "pending",
  } as ActionCard["data"],
};

describe("workbench-ui SSR 渲染（无 window）", () => {
  it("CardRenderer：协作计划挂起卡 SSR 不炸，计划步骤进 HTML", async () => {
    const { html, warn } = await ssr(CardRenderer, { card: pendingPlanCard, onSubmitAction: async () => ({ ok: true, status: 200 }) });
    expect(warn).toEqual([]);
    expect(html).toContain("SSR 计划");
    expect(html).toContain("构建镜像");
    expect(html).toContain("确认计划");
  });

  it("CardRenderer：未注册组件 fallback SSR 不炸（JSON 降级展示进 HTML）", async () => {
    const card: ActionCard = {
      id: "ui-ssr-fallback",
      type: "ui",
      data: { component: "ssr_unregistered_card", props: { k: 1 } },
    };
    const { html, warn } = await ssr(CardRenderer, { card });
    expect(warn).toEqual([]);
    expect(html).toContain("ssr_unregistered_card");
  });

  it("UsagePanel：数据域 ref 注入 SSR 不炸，KPI 标签进 HTML", async () => {
    const usage = {
      preset: { value: "24h" },
      isCustom: { value: false },
      loading: { value: false },
      summary: { value: { tokens: 128, costUsd: 0.42, recordCount: 2, byModel: { glm: { tokens: 128, costUsd: 0.42 } } } },
      limits: { value: { windowMs: 86_400_000, windowTokenLimit: 0, windowUsdLimit: 0 } },
      quotaUsage: { value: null },
      currentSessionCost: { value: null },
      setPreset: () => {},
      setCustomRange: () => {},
    };
    const { html, warn } = await ssr(UsagePanel, { usage, locale: "zh-CN" });
    expect(warn).toEqual([]);
    expect(html).toContain("Tokens");
    expect(html).toContain("Cost");
  });

  it("DockedPlanBar：折叠态步骤不进 HTML（抽屉不渲染）、计数进 HTML；展开态步骤可见", async () => {
    const collapsed = await ssr(DockedPlanBar, {
      steps: [{ id: "s1", title: "构建镜像" }],
      completed: 0,
      expanded: false,
    });
    expect(collapsed.warn).toEqual([]);
    expect(collapsed.html).toContain("0/1");
    expect(collapsed.html).not.toContain("构建镜像"); // 折叠 = 抽屉剪裁，步骤不出 SSR HTML

    const expanded = await ssr(DockedPlanBar, {
      steps: [{ id: "s1", title: "构建镜像" }],
      completed: 0,
      expanded: true,
    });
    expect(expanded.warn).toEqual([]);
    expect(expanded.html).toContain("构建镜像");
  });
});
