/** VaContextView SSR smoke：水位带透传 + 分区清单（分组/徽标/未注入块）+ 详情 + 空态/失败态。 */
import { describe, expect, it } from "vitest";
import { createSSRApp, h } from "vue";
import { renderToString } from "@vue/server-renderer";
import { VaContextView } from "../src";
import type { ContextGroup, ContextInventory, ContextMeter, ContextPart } from "../src";

const parts: ContextPart[] = [
  { id: "system", label: "系统提示", tokens: 6200, kind: "system" },
  { id: "history", label: "对话历史", tokens: 3400, kind: "history" },
  { id: "tools", label: "工具结果", tokens: 700, kind: "tools" },
];

const meter: ContextMeter = {
  parts,
  capacity: 128_000,
  used: 10_300,
  budget: 108_800,
  usedSource: "reported",
};

const groups: ContextGroup[] = [
  {
    id: "system",
    label: "系统提示",
    tokens: 620,
    items: [
      { id: "system:identity", label: "身份与角色", kind: "system", tokens: 320, preview: "你是一个高级智能体助手…", flags: ["builtin"], counted: true, enabled: true },
      { id: "system:custom-instructions", label: "用户自定义指令", kind: "system", tokens: 0, preview: "配置已关闭，本轮未注入", flags: ["user"], counted: false, enabled: false },
    ],
  },
  {
    id: "tools",
    label: "工具定义",
    tokens: 300,
    items: [
      { id: "tool:bash_run", label: "bash_run", kind: "tools", tokens: 300, preview: "schema 已下发", flags: ["builtin"], counted: true },
      { id: "tool:web_search", label: "web_search", kind: "tools", tokens: 180, preview: "仅目录可见 · 激活后才下发 schema", flags: ["deferred"], counted: false },
    ],
  },
  {
    id: "history",
    label: "历史轮次",
    tokens: 340,
    items: [
      { id: "history:0", label: "第 1 轮", kind: "history", tokens: 340, preview: "user→assistant×1 · 把发布拆成独立工作流", counted: true, turnIndex: 0 },
    ],
  },
];

const inventory: ContextInventory = { groups };

describe("VaContextView SSR", () => {
  it("水位带 + 三分组 + 徽标/未注入行 + 详情正文 + 主数字口径", async () => {
    const html = await renderToString(
      createSSRApp({
        render: () =>
          h(VaContextView, {
            meter,
            inventory,
            running: true,
            samplingStep: 3,
            selection: {
              selectedId: "history:0",
              detail: { id: "history:0", text: "[user]\n把发布拆成独立工作流", tokens: 340, roles: "user→assistant×1" },
            },
          }),
      })
    );

    // 水位带：复用 VaContextWindow（分段格子 + 容量）
    expect(html).toContain("va-ctx");
    expect(html).toContain("va-ctxv__head");
    expect(html).toContain("剩余");
    expect(html).toContain("预算 85%");
    // 主数字口径必须自报出处（两个数在长会话里会差几个百分点）
    expect(html).toContain("主数字：服务端上报");
    // 运行中采样口径（不假装实时）
    expect(html).toContain("运行中");
    expect(html).toContain("采样自第 3 步");

    // 分区清单
    expect(html).toContain("va-ctxv__list");
    expect(html).toContain("系统提示");
    expect(html).toContain("工具定义");
    expect(html).toContain("历史轮次");
    expect(html).toContain('role="tree"');
    // 徽标：来源内置不占位，延迟/用户保留
    expect(html).toContain('data-flag="deferred"');
    expect(html).toContain('data-flag="user"');
    expect(html).not.toContain('data-flag="builtin"');
    // 未注入块：删除线态 + 不计入合计
    expect(html).toContain("data-disabled-row");
    expect(html).toContain("配置已关闭");
    expect(html).toContain("data-muted");

    // 选中态 + 详情（含轮次形态摘要）
    expect(html).toContain('aria-selected="true"');
    expect(html).toContain("把发布拆成独立工作流");
    expect(html).toContain("user→assistant×1");
    expect(html).toContain("在轨迹中定位");
  });

  it("失败态优先于空态（不把 404/500 显示成「没有历史」）", async () => {
    const html = await renderToString(
      createSSRApp({
        render: () => h(VaContextView, { meter, inventory, error: "Workspace [ws-1] not found" }),
      })
    );
    expect(html).toContain("读取上下文失败");
    expect(html).toContain("Workspace [ws-1] not found");
    expect(html).toContain("重试");
    expect(html).not.toContain("还没有可重建的上下文快照");
  });

  it("空态（无历史）与加载态各说各话", async () => {
    const empty = await renderToString(
      createSSRApp({
        render: () =>
          h(VaContextView, { meter, inventory: { groups: [] }, emptyReason: "no_history" }),
      })
    );
    expect(empty).toContain("还没有可重建的上下文快照");

    const loading = await renderToString(
      createSSRApp({ render: () => h(VaContextView, { meter, inventory: { groups: [] }, loading: true }) })
    );
    expect(loading).toContain("正在读取上下文");
    expect(loading).not.toContain("还没有可重建的上下文快照");
  });

  it("系统提示口径漂移：显著不一致时头部如实标注", async () => {
    const html = await renderToString(
      createSSRApp({
        render: () =>
          h(VaContextView, {
            meter,
            inventory: {
              groups,
              systemDrift: { snapshotTokens: 719, assembledTokens: 5674, diverged: true },
            },
          }),
      })
    );
    expect(html).toContain("系统提示与快照不一致");
    expect(html).toContain("719");

    const aligned = await renderToString(
      createSSRApp({
        render: () =>
          h(VaContextView, {
            meter,
            inventory: {
              groups,
              systemDrift: { snapshotTokens: 700, assembledTokens: 719, diverged: false },
            },
          }),
      })
    );
    expect(aligned).not.toContain("系统提示与快照不一致");
  });

  it("选中项在折叠组时首屏不吞它（组保持展开）", async () => {
    // 造 14 行 > 12 行预算 → 默认全折叠；但选中项所在组必须展开
    const many: ContextGroup[] = [
      {
        id: "history",
        label: "历史轮次",
        tokens: 0,
        items: Array.from({ length: 14 }, (_, i) => ({
          id: `history:${i}`,
          label: `第 ${i + 1} 轮`,
          kind: "history" as const,
          tokens: 10,
          counted: true,
          turnIndex: i,
        })),
      },
    ];
    const html = await renderToString(
      createSSRApp({
        render: () =>
          h(VaContextView, {
            meter,
            inventory: { groups: many },
            selection: { selectedId: "history:3" },
          }),
      })
    );
    // 选中行可见（组被强制展开）
    expect(html).toContain('data-row="history:3"');
    expect(html).toContain('aria-selected="true"');
  });
});
