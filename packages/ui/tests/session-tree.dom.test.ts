/**
 * VaSessionTree confirmMode / footer 插槽测试（happy-dom 真实挂载）：
 * - confirmMode 默认（inline）：首次点删除只进入行内确认态（data-danger + 「确认?」），二次点击才发事件
 * - confirmMode="none"：首次点击即发 remove / removeWorkspace（宿主路由 vaConfirm），不出现确认态
 * - footer 插槽：渲染宿主注入内容
 */
// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { mount, type VueWrapper } from "@vue/test-utils";
import { nextTick } from "vue";
import VaSessionTree from "../src/components/session-tree/VaSessionTree.vue";
import type { SessionTreeProps, TreeSession, TreeWorkspace } from "../src/components/session-tree/types";

const WS: TreeWorkspace[] = [{ id: "ws1", name: "工作区一" }];
const SESS: TreeSession[] = [
  { id: "s1", title: "会话甲", createdAt: 1, updatedAt: 2, archived: false, workspaceId: "ws1" },
];
const ARCHIVED: TreeSession[] = [
  { id: "s2", title: "归档乙", createdAt: 3, updatedAt: 4, archived: true, workspaceId: "ws1" },
];

function mountTree(props: Partial<SessionTreeProps> = {}, footer?: string) {
  return mount(VaSessionTree, {
    props: {
      workspaces: WS,
      sessions: SESS,
      archived: ARCHIVED,
      currentWorkspaceId: "ws1",
      currentSessionId: "",
      ...props,
    },
    slots: footer ? { footer: footer } : {},
  });
}

const settle = async () => {
  await nextTick();
  await nextTick();
};

const delSessionBtn = (w: VueWrapper) => w.findAll("button").find((b) => b.attributes("aria-label") === "删除")!;
const delWsBtn = (w: VueWrapper) => w.findAll("button").find((b) => b.attributes("aria-label") === "删除工作区")!;

/** 登记挂载的 wrapper，用例结束统一 unmount */
const mounted: VueWrapper[] = [];
afterEach(() => {
  while (mounted.length) mounted.pop()!.unmount();
  document.body.innerHTML = "";
});

describe("VaSessionTree confirmMode", () => {
  it("默认 inline：首次点击只进入行内确认态，二次点击才发 remove", async () => {
    const w = mountTree();
    mounted.push(w);
    await delSessionBtn(w).trigger("click");
    await settle();
    expect(w.emitted("remove")).toBeUndefined();
    // 确认态下 aria-label 变为「确认删除」，改按 data-danger 定位同一颗按钮
    const dangerBtn = w.findAll("button").find((b) => b.attributes("data-danger") !== undefined);
    expect(dangerBtn).toBeTruthy();
    expect(dangerBtn!.text()).toContain("确认?");

    await dangerBtn!.trigger("click");
    await settle();
    expect(w.emitted("remove")).toEqual([["s1"]]);
  });

  it('confirmMode="none"：首次点击即发 remove / removeWorkspace，无确认态', async () => {
    const w = mountTree({ confirmMode: "none" });
    mounted.push(w);

    await delSessionBtn(w).trigger("click");
    await settle();
    expect(w.emitted("remove")).toEqual([["s1"]]);
    expect(delSessionBtn(w).attributes("data-danger")).toBeUndefined();

    await delWsBtn(w).trigger("click");
    await settle();
    expect(w.emitted("removeWorkspace")).toEqual([["ws1"]]);
  });

  it("footer 插槽渲染宿主注入内容", () => {
    const w = mountTree({}, "<button class='foot-btn'>设置</button>");
    mounted.push(w);
    const foot = w.find(".va-stree__footer");
    expect(foot.exists()).toBe(true);
    expect(foot.find(".foot-btn").text()).toBe("设置");
  });

  it("不传 footer 插槽时不渲染 footer 容器", () => {
    const w = mountTree();
    mounted.push(w);
    expect(w.find(".va-stree__footer").exists()).toBe(false);
  });

  it("未分组（orphans）会话正确渲染在 va-stree__list-clip 内并展示时间与操作按钮", () => {
    const w = mountTree({
      workspaces: [{ id: "ws1", name: "工作区一" }],
      sessions: [
        { id: "s-orphan", title: "未分组孤儿会话", createdAt: 1, updatedAt: Date.now() - 5000, archived: false },
      ],
      hoverOps: true,
    });
    mounted.push(w);

    const orphanGroup = w.findAll(".va-stree__group").find((g) => g.find(".va-stree__ws-name").text() === "未分组");
    expect(orphanGroup).toBeTruthy();
    expect(orphanGroup!.find(".va-stree__list-clip").exists()).toBe(true);

    const orphanSession = orphanGroup!.find(".va-stree__session");
    expect(orphanSession.exists()).toBe(true);
    expect(orphanSession.find(".va-stree__session-title").text()).toBe("未分组孤儿会话");
    expect(orphanSession.find(".va-stree__time").text()).toContain("刚刚");

    // 存在操作按钮（置顶、重命名、归档、删除）
    const ops = orphanSession.findAll(".va-stree__op");
    expect(ops.length).toBe(4);
  });

  it("断裂4：envoyAlive 渲染特使存活徽标；running 不再兼任特使存活（分维度）", () => {
    const w = mountTree({
      sessions: [
        // 特使存活但主轮次空闲：琥珀脉冲点不亮，徽标独立呈现
        { id: "s-envoy", title: "特使活跃的会话", createdAt: 1, updatedAt: 2, archived: false, workspaceId: "ws1", envoyAlive: true },
        // 主轮次在跑：脉冲点亮，无特使徽标
        { id: "s-run", title: "主轮次在跑", createdAt: 1, updatedAt: 2, archived: false, workspaceId: "ws1", running: true },
        // 两维均无：都不可见
        { id: "s-idle", title: "空闲会话", createdAt: 1, updatedAt: 2, archived: false, workspaceId: "ws1" },
      ],
    });
    mounted.push(w);

    const envoyRow = w.findAll(".va-stree__session").find((r) => r.text().includes("特使活跃的会话"))!;
    expect(envoyRow.find(".va-stree__envoy-tag").exists()).toBe(true);
    expect(envoyRow.find(".va-stree__envoy-tag").text()).toBe("特使活跃");
    // 主轮次空闲：running 琥珀点不亮（分维度核心断言）
    expect(envoyRow.find(".va-stree__dot--run").exists()).toBe(false);

    const runRow = w.findAll(".va-stree__session").find((r) => r.text().includes("主轮次在跑"))!;
    expect(runRow.find(".va-stree__dot--run").exists()).toBe(true);
    expect(runRow.find(".va-stree__envoy-tag").exists()).toBe(false);

    const idleRow = w.findAll(".va-stree__session").find((r) => r.text().includes("空闲会话"))!;
    expect(idleRow.find(".va-stree__dot--run").exists()).toBe(false);
    expect(idleRow.find(".va-stree__envoy-tag").exists()).toBe(false);
  });
});

describe("VaSessionTree 搜索过滤（无匹配的工作区组不展示）", () => {
  const MULTI_WS: TreeWorkspace[] = [
    { id: "ws1", name: "有匹配的工作区" },
    { id: "ws2", name: "无匹配的工作区" },
  ];
  const MULTI_SESS: TreeSession[] = [
    { id: "s1", title: "会话甲", createdAt: 1, updatedAt: 2, archived: false, workspaceId: "ws1" },
    { id: "s2", title: "会话乙", createdAt: 3, updatedAt: 4, archived: false, workspaceId: "ws2" },
  ];

  async function mountWithKeyword(keyword: string): Promise<VueWrapper> {
    const w = mount(VaSessionTree, {
      props: {
        workspaces: MULTI_WS,
        sessions: MULTI_SESS,
        archived: [],
        currentWorkspaceId: "",
        currentSessionId: "",
        searchable: true,
        newSession: true,
      },
    });
    mounted.push(w);
    const input = w.find(".va-stree__search input");
    (input.element as HTMLInputElement).value = keyword;
    await input.trigger("input");
    await settle();
    return w;
  }

  it("搜索命中 ws1 → ws2 组（含组头）整体不渲染", async () => {
    const w = await mountWithKeyword("会话甲");
    expect(w.text()).toContain("有匹配的工作区");
    expect(w.text()).not.toContain("无匹配的工作区");
  });

  it("清空关键词 → 全部组恢复展示（非搜索态组头承载入口）", async () => {
    const w = await mountWithKeyword("");
    expect(w.text()).toContain("有匹配的工作区");
    expect(w.text()).toContain("无匹配的工作区");
  });

  it("全无命中 → 搜索空态文案（逐组隐藏后自然到达）", async () => {
    const w = await mountWithKeyword("不存在的关键词xyz");
    expect(w.text()).toContain("没有匹配「不存在的关键词xyz」的会话");
    expect(w.text()).not.toContain("无匹配的工作区");
  });
});

describe("VaSessionTree 工作区分组默认折叠态（collapsible）", () => {
  const TWO_WS: TreeWorkspace[] = [
    { id: "ws-full", name: "有会话工作区" },
    { id: "ws-empty", name: "空工作区" },
  ];
  const FULL_SESS: TreeSession[] = [
    { id: "s1", title: "会话甲", createdAt: 1, updatedAt: 2, archived: false, workspaceId: "ws-full" },
  ];

  const groupOf = (w: VueWrapper, name: string) =>
    w.findAll(".va-stree__group").find((g) => g.find(".va-stree__ws-name").text() === name)!;
  const toggleBtn = (w: VueWrapper, label: string) =>
    w.findAll("button").find((b) => b.attributes("aria-label") === label)!;

  it("有会话的组默认展开，空组（无会话）默认收起", () => {
    const w = mount(VaSessionTree, {
      props: {
        workspaces: TWO_WS,
        sessions: FULL_SESS,
        archived: [],
        currentWorkspaceId: "",
        currentSessionId: "",
        collapsible: true,
      },
    });
    mounted.push(w);
    expect(groupOf(w, "有会话工作区").find(".va-stree__list").exists()).toBe(true);
    expect(groupOf(w, "空工作区").find(".va-stree__list").exists()).toBe(false);
    // 空组仍渲染组头（承载「＋」建会话 / 删除入口）与会话数徽标
    expect(groupOf(w, "空工作区").find(".va-stree__count").text()).toBe("0");
  });

  it("空组获得首个会话（0→N）时自动展开一次", async () => {
    const w = mount(VaSessionTree, {
      props: {
        workspaces: [{ id: "ws-empty", name: "空工作区" }],
        sessions: [],
        archived: [],
        currentWorkspaceId: "ws-empty",
        currentSessionId: "",
        collapsible: true,
      },
    });
    mounted.push(w);
    expect(groupOf(w, "空工作区").find(".va-stree__list").exists()).toBe(false);

    await w.setProps({
      sessions: [{ id: "s-new", title: "新会话", createdAt: 1, updatedAt: 2, archived: false, workspaceId: "ws-empty" }],
    });
    await settle();
    expect(groupOf(w, "空工作区").find(".va-stree__list").exists()).toBe(true);
  });

  it("手动折叠在 props 更新后保持；后到的工作区按当时会话数定默认态", async () => {
    const w = mount(VaSessionTree, {
      props: {
        workspaces: TWO_WS,
        sessions: FULL_SESS,
        archived: [],
        currentWorkspaceId: "",
        currentSessionId: "",
        collapsible: true,
      },
    });
    mounted.push(w);

    // 手动收起「有会话工作区」
    await toggleBtn(w, "收起 有会话工作区 的会话").trigger("click");
    await settle();
    expect(groupOf(w, "有会话工作区").find(".va-stree__list").exists()).toBe(false);

    // 新增一个带会话的工作区：新组默认展开，已手动收起的组不被强制展开
    await w.setProps({
      workspaces: [...TWO_WS, { id: "ws-late", name: "后到工作区" }],
      sessions: [
        ...FULL_SESS,
        { id: "s2", title: "会话乙", createdAt: 3, updatedAt: 4, archived: false, workspaceId: "ws-late" },
      ],
    });
    await settle();
    expect(groupOf(w, "后到工作区").find(".va-stree__list").exists()).toBe(true);
    expect(groupOf(w, "有会话工作区").find(".va-stree__list").exists()).toBe(false);

    // 手动折叠仍可再展开
    await toggleBtn(w, "展开 有会话工作区 的会话").trigger("click");
    await settle();
    expect(groupOf(w, "有会话工作区").find(".va-stree__list").exists()).toBe(true);
  });

  it("非 collapsible（平铺）不受影响：空组仍直接渲染列表区", () => {
    const w = mount(VaSessionTree, {
      props: {
        workspaces: [{ id: "ws-empty", name: "空工作区" }],
        sessions: [],
        archived: [],
        currentWorkspaceId: "",
        currentSessionId: "",
      },
    });
    mounted.push(w);
    expect(groupOf(w, "空工作区").find(".va-stree__list").exists()).toBe(true);
    expect(groupOf(w, "空工作区").text()).toContain("暂无会话");
  });

  it("collapsible 运行时 false→true：按默认态语义补初始化（有会话展开、空组收起）", async () => {
    const w = mount(VaSessionTree, {
      props: {
        workspaces: TWO_WS,
        sessions: FULL_SESS,
        archived: [],
        currentWorkspaceId: "",
        currentSessionId: "",
        collapsible: false,
      },
    });
    mounted.push(w);
    // 平铺态无折叠 chevron
    expect(toggleBtn(w, "收起 有会话工作区 的会话")).toBeUndefined();

    await w.setProps({ collapsible: true });
    await settle();
    expect(groupOf(w, "有会话工作区").find(".va-stree__list").exists()).toBe(true);
    expect(groupOf(w, "空工作区").find(".va-stree__list").exists()).toBe(false);
  });
});
