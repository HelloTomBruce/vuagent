// @vitest-environment happy-dom
/**
 * ConsoleEnvoysTab 结构测试（TASK-161）：
 * - 六态排序（询问中 > 运行中 > 终态）与徽标文案
 * - 条件显隐数据面（无派发 → 空态；有派发 → 台账）
 * - 选中 → 详情加载 → 询问卡纯展示（无代批按钮——设计拍板）
 * - 操作按钮触发对应 API
 */
import { describe, expect, it, vi, beforeEach } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import ConsoleEnvoysTab from "./ConsoleEnvoysTab.vue";

const mockList = vi.fn();
const mockGet = vi.fn();
const mockReplay = vi.fn();
const mockAction = vi.fn();
const mockDelete = vi.fn();

vi.mock("../api/client", () => ({
  listEnvoyMissions: (...a: unknown[]) => mockList(...a),
  getEnvoyMission: (...a: unknown[]) => mockGet(...a),
  getEnvoyMissionReplay: (...a: unknown[]) => mockReplay(...a),
  envoyMissionAction: (...a: unknown[]) => mockAction(...a),
  deleteEnvoyMission: (...a: unknown[]) => mockDelete(...a),
  streamEnvoyMission: () => () => {}, // 测试态：空订阅（详情流不在本 spec 范围）
}));

const mockConfirm = vi.fn();
const mockToasterAdd = vi.fn();
vi.mock("@vuagent/ui", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@vuagent/ui")>();
  return {
    ...actual,
    vaConfirm: (...a: unknown[]) => mockConfirm(...a),
    vaToaster: { add: (...a: unknown[]) => mockToasterAdd(...a) },
  };
});

const M_DONE = {
  id: "m-done",
  title: "统计文件数",
  status: "completed",
  finishedAt: 100,
  startedAt: 90,
  report: { status: "completed", summary: "761 个", metrics: { steps: 2 } },
};
const M_RUNNING = {
  id: "m-run",
  title: "跑基准",
  status: "running",
  startedAt: 95,
  pendingAnswer: false,
};
const M_ASK = {
  id: "m-ask",
  title: "写迁移脚本",
  status: "running",
  startedAt: 97,
  pendingAnswer: true,
  escalations: [{ actionId: "a-1", tool: "bash_run", args: { command: "x" }, resolved: false }],
};

function mountTab() {
  return mount(ConsoleEnvoysTab, {
    props: { sessionId: "parent-1", active: true },
  });
}

beforeEach(() => {
  mockList.mockReset();
  mockGet.mockReset();
  mockReplay.mockReset();
  mockAction.mockReset();
  mockDelete.mockReset();
  mockConfirm.mockReset();
  mockConfirm.mockResolvedValue(true);
  mockToasterAdd.mockReset();
  mockList.mockResolvedValue({
    missions: [M_RUNNING, M_ASK, M_DONE],
    counts: { running: 2, pendingAnswer: 1, paused: 0, terminal: 1 },
  });
  mockGet.mockImplementation(async (id: string) => {
    const m = [M_DONE, M_RUNNING, M_ASK].find((x) => x.id === id)!;
    return { mission: { ...m }, turns: [{ id: "s:t1", prompt: "p", status: "done", stepCount: 2 }] };
  });
  mockReplay.mockResolvedValue({
    id: "s-1",
    turns: [{ prompt: "p1", content: "c1", status: "done", stepCount: 2 }],
  });
  mockAction.mockResolvedValue({ ok: true });
  mockDelete.mockResolvedValue({ ok: true });
});

describe("ConsoleEnvoysTab", () => {
  it("六态排序：询问中最前，其后运行中，终态殿后；徽标文案正确", async () => {
    const w = mountTab();
    await flushPromises();
    const rows = w.findAll(".va-envoy__row");
    expect(rows).toHaveLength(3);
    expect(rows[0].text()).toContain("待答复");
    expect(rows[0].text()).toContain("写迁移脚本");
    expect(rows[1].text()).toContain("运行中");
    expect(rows[2].text()).toContain("已完成");
  });

  it("选中 → 详情加载：任务区 + 询问卡（纯展示，无代批按钮）", async () => {
    const w = mountTab();
    await flushPromises();
    await w.findAll(".va-envoy__row")[0].trigger("click");
    await flushPromises();
    expect(mockGet).toHaveBeenCalledWith("m-ask");
    expect(w.find(".va-envoy__ask").exists()).toBe(true);
    expect(w.find(".va-envoy__ask").text()).toContain("已转交派发 agent 裁决");
    // 拍板：console 无代批按钮
    const askHtml = w.find(".va-envoy__ask").html();
    expect(askHtml).not.toContain("answer_mission");
    // 详情区无操作按钮（操作已迁至列表行 hover 图标）
    expect(w.find(".va-envoy__detail .va-envoy__op").exists()).toBe(false);
  });

  it("操作按钮触发对应 API（暂停）", async () => {
    const w = mountTab();
    await flushPromises();
    // 选运行中的（非询问）
    await w.findAll(".va-envoy__row")[1].trigger("click");
    await flushPromises();
    const pauseBtn = w.findAll(".va-envoy__op").filter((n) => n.attributes("title") === "暂停")[0];
    expect(pauseBtn).toBeTruthy();
    await pauseBtn.trigger("click");
    await flushPromises();
    expect(mockAction).toHaveBeenCalledWith("m-run", "pause");
  });

  it("终态行有删除按钮，模态确认（danger tone）后触发 DELETE + 列表刷新", async () => {
    const w = mountTab();
    await flushPromises();
    await w.findAll(".va-envoy__row")[2].trigger("click"); // completed
    await flushPromises();
    const delBtn = w.findAll(".va-envoy__op").filter((n) => n.attributes("title") === "删除")[0];
    expect(delBtn).toBeTruthy();
    const callsBefore = mockList.mock.calls.length;
    await delBtn.trigger("click");
    await flushPromises();
    expect(mockDelete).toHaveBeenCalledWith("m-done");
    expect(mockList.mock.calls.length).toBeGreaterThan(callsBefore);
    expect(mockConfirm).toHaveBeenCalledTimes(1);
    expect(mockConfirm.mock.calls[0][0]).toMatchObject({ tone: "danger" });
  });

  it("操作在途：按钮 disabled + spinner；resolve 后状态即时刷新", async () => {
    let resolveAction: (v: { ok: boolean }) => void = () => {};
    mockAction.mockImplementation(
      () => new Promise<{ ok: boolean }>((r) => (resolveAction = r))
    );
    const w = mountTab();
    await flushPromises();
    // 操作以行为作用域（hover-ops 迁移后每行自带操作图标）
    const runRow = w.findAll(".va-envoy__row")[1]; // 运行中
    await runRow.trigger("click");
    await flushPromises();
    const opsInRow = () => runRow.findAll(".va-envoy__op");
    const pauseBtn = opsInRow().filter((n) => n.attributes("title") === "暂停")[0];
    await pauseBtn.trigger("click");
    await flushPromises();
    // 在途：图标按钮 disabled + spinner（图标替换为旋转态）
    const actingBtn = opsInRow().filter((n) => n.attributes("title") === "暂停")[0];
    expect(actingBtn).toBeTruthy();
    expect(actingBtn.attributes("disabled")).toBeDefined();
    expect(w.find(".va-envoy__spin").exists()).toBe(true);
    // 同行其他动作也被禁用（一特使同时仅一个在途操作）
    const cancelBtn = opsInRow().filter((n) => n.attributes("title") === "取消")[0];
    expect(cancelBtn?.attributes("disabled")).toBeDefined();

    resolveAction({ ok: true });
    await flushPromises();
    await flushPromises();
    // resolve 后：按钮恢复（非 disabled），列表已刷新
    const restored = opsInRow().filter((n) => n.attributes("title") === "暂停");
    expect(restored[0]?.attributes("disabled")).toBeUndefined();
  });

  it("暂停失败（跨进程 404）→ toast 警告可见，不再静默无反应", async () => {
    mockAction.mockResolvedValue({ ok: false, code: "MISSION_NOT_FOUND", message: "未知 mission" });
    const w = mountTab();
    await flushPromises();
    // 选运行中的
    await w.findAll(".va-envoy__row")[1].trigger("click");
    await flushPromises();
    const pauseBtn = w.findAll(".va-envoy__op").filter((n) => n.attributes("title") === "暂停")[0];
    await pauseBtn.trigger("click");
    await flushPromises();
    expect(mockToasterAdd).toHaveBeenCalledTimes(1);
    expect(mockToasterAdd.mock.calls[0][0]).toMatchObject({ kind: "warning" });
    // 失败路径不刷新列表
    expect(mockList.mock.calls.length).toBe(1);
  });

  it("模态取消 → 不触发 DELETE", async () => {
    mockConfirm.mockResolvedValue(false);
    const w = mountTab();
    await flushPromises();
    await w.findAll(".va-envoy__row")[2].trigger("click");
    await flushPromises();
    const delBtn = w.findAll(".va-envoy__op").filter((n) => n.attributes("title") === "删除")[0];
    await delBtn.trigger("click");
    await flushPromises();
    expect(mockConfirm).toHaveBeenCalledTimes(1);
    expect(mockDelete).not.toHaveBeenCalled();
  });

  it("无派发 → 空态文案", async () => {
    mockList.mockResolvedValue({ missions: [], counts: { running: 0, pendingAnswer: 0, paused: 0, terminal: 0 } });
    const w = mountTab();
    await flushPromises();
    expect(w.text()).toContain("本会话尚未派发特使");
  });
});
