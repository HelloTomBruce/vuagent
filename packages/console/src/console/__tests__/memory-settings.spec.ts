// @vitest-environment happy-dom
/**
 * useConsoleMemory 数据域单测（TASK-180）：
 * vi.mock 隔离 /api/memory 封装——取数映射（status→paused、archived 不出现）、
 * 编辑回写、暂停/恢复、遗忘移除、恢复托盘重拉；服务端错误（httpSend 抛 Error）→ toast 不落库。
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { defineComponent, h } from "vue";
import { mount } from "@vue/test-utils";

const listMemories = vi.fn();
const editMemory = vi.fn();
const memoryAction = vi.fn();

vi.mock("../api/client", () => ({
  listMemories: (...args: unknown[]) => listMemories(...args),
  editMemory: (...args: unknown[]) => editMemory(...args),
  memoryAction: (...args: unknown[]) => memoryAction(...args),
}));

import { useConsoleMemory, type MemorySettingsItem } from "../composables/useConsoleMemory";

/** 裸 setup 宿主：composable 挂进组件上下文（useConsoleCopy 的 getCurrentInstance 守卫走 store 回退） */
function mountMemory() {
  let api: ReturnType<typeof useConsoleMemory> | null = null;
  const Host = defineComponent({
    setup() {
      api = useConsoleMemory(() => "ws-1");
      return () => h("div");
    },
  });
  mount(Host);
  return api!;
}

const entity = (over: Partial<Record<string, unknown>> & { id: string; title: string }) => ({
  workspaceRoot: "/tmp",
  category: "环境",
  status: "active",
  confidence: 80,
  createdAt: 1,
  updatedAt: 1,
  ...over,
});

beforeEach(() => {
  listMemories.mockReset();
  editMemory.mockReset();
  memoryAction.mockReset();
});

describe("useConsoleMemory（TASK-180 记忆设置数据域）", () => {
  it("fetchMemories：映射为面板条目（text=title、paused=status），无 workspaceId 不发请求", async () => {
    const api = mountMemory();
    listMemories.mockResolvedValue({
      workspaceId: "ws-1",
      memories: [
        entity({ id: "a", title: "甲", status: "active" }),
        entity({ id: "b", title: "乙", status: "paused" }),
      ],
    });
    await api.fetchMemories();
    expect(listMemories).toHaveBeenCalledWith("ws-1");
    expect(api.memories.value.map((m: MemorySettingsItem) => [m.id, m.text, m.paused])).toEqual([
      ["a", "甲", false],
      ["b", "乙", true],
    ]);

    const empty = useConsoleMemory(() => undefined);
    await empty.fetchMemories();
    expect(listMemories).toHaveBeenCalledTimes(1); // 无工作区不发请求
  });

  it("取数失败置 loadError（null 返回 / 抛错两态）", async () => {
    const api = mountMemory();
    listMemories.mockResolvedValue(null);
    await api.fetchMemories();
    expect(api.memoriesError.value).not.toBe("");

    const api2 = mountMemory();
    listMemories.mockRejectedValue(new Error("boom"));
    await api2.fetchMemories();
    expect(api2.memoriesError.value).not.toBe("");
  });

  it("onEditMemory：以服务端确认回写标题；服务端 409（同义冲突）抛错 → toast 不改本地", async () => {
    const api = mountMemory();
    listMemories.mockResolvedValue({
      workspaceId: "ws-1",
      memories: [entity({ id: "a", title: "原标题" })],
    });
    await api.fetchMemories();

    editMemory.mockResolvedValue({ memory: entity({ id: "a", title: "新标题" }) });
    await api.onEditMemory("a", "新标题");
    expect(editMemory).toHaveBeenCalledWith("a", { title: "新标题" });
    expect(api.memories.value[0].text).toBe("新标题");

    editMemory.mockRejectedValue(new Error("已存在同义记忆（id=b）：乙"));
    await api.onEditMemory("a", "乙");
    expect(api.memories.value[0].text).toBe("新标题"); // 失败不落库
  });

  it("onPauseMemory：pause/resume 按服务端确认回写 paused；onForgetMemory 本地移除", async () => {
    const api = mountMemory();
    listMemories.mockResolvedValue({
      workspaceId: "ws-1",
      memories: [entity({ id: "a", title: "甲", status: "active" })],
    });
    await api.fetchMemories();

    memoryAction.mockResolvedValue({ memory: entity({ id: "a", title: "甲", status: "paused" }) });
    await api.onPauseMemory("a", true);
    expect(memoryAction).toHaveBeenCalledWith("a", "pause");
    expect(api.memories.value[0].paused).toBe(true);

    memoryAction.mockResolvedValue({ memory: entity({ id: "a", title: "甲", status: "active" }) });
    await api.onPauseMemory("a", false);
    expect(memoryAction).toHaveBeenLastCalledWith("a", "resume");
    expect(api.memories.value[0].paused).toBe(false);

    memoryAction.mockResolvedValue({ memory: entity({ id: "a", title: "甲", status: "archived" }) });
    await api.onForgetMemory("a");
    expect(memoryAction).toHaveBeenLastCalledWith("a", "forget");
    expect(api.memories.value).toHaveLength(0);
  });

  it("onRestoreMemory：逐条 restore 后重拉清单（保持服务端排序真值）；全失败不重拉", async () => {
    const api = mountMemory();
    listMemories.mockResolvedValue({ workspaceId: "ws-1", memories: [] });
    await api.fetchMemories();

    memoryAction.mockResolvedValue({ memory: entity({ id: "a", title: "甲" }) });
    listMemories.mockResolvedValue({
      workspaceId: "ws-1",
      memories: [entity({ id: "a", title: "甲" })],
    });
    await api.onRestoreMemory([{ id: "a", text: "甲", category: "环境", paused: false }]);
    expect(memoryAction).toHaveBeenCalledWith("a", "restore");
    expect(listMemories).toHaveBeenCalledTimes(2); // restore 后重拉
    expect(api.memories.value).toHaveLength(1);

    memoryAction.mockRejectedValue(new Error("未被遗忘"));
    const callsBefore = listMemories.mock.calls.length;
    await api.onRestoreMemory([{ id: "x", text: "x", category: "环境", paused: false }]);
    expect(listMemories.mock.calls.length).toBe(callsBefore); // 全失败不重拉
  });
});
