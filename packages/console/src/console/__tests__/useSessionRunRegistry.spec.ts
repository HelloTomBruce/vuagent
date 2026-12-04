import { describe, expect, it } from "vitest";
import { reactive, ref } from "vue";
import {
  appendReactiveTurn,
  useSessionRunRegistry,
} from "../composables/hooks/useSessionRunRegistry";
import type { MessageTurn } from "../types";

const getActiveSessionId = () => "sess-active";

const turn = (id: string): MessageTurn =>
  ({ id, role: "assistant", content: "", blocks: [] }) as unknown as MessageTurn;

describe("useSessionRunRegistry（TASK-113）", () => {
  it("markRunning/markStopped：运行态与控制器登记/清理", () => {
    const registry = useSessionRunRegistry(getActiveSessionId);
    const ctrl = new AbortController();
    registry.markRunning("sess-1", ctrl);
    expect(registry.sessionRunningMap.get("sess-1")).toBe(true);
    expect(registry.getAbortController("sess-1")).toBe(ctrl);

    registry.markStopped("sess-1");
    expect(registry.sessionRunningMap.get("sess-1")).toBe(false);
    expect(registry.getAbortController("sess-1")).toBeUndefined();
  });

  it("isActiveSession：空目标视为活跃；异会话不活跃", () => {
    const registry = useSessionRunRegistry(getActiveSessionId);
    expect(registry.isActiveSession(undefined)).toBe(true);
    expect(registry.isActiveSession("sess-active")).toBe(true);
    expect(registry.isActiveSession("sess-other")).toBe(false);
  });

  it("cacheTurns 缓存会话 turns 引用", () => {
    const registry = useSessionRunRegistry(getActiveSessionId);
    const turns = [turn("t1")];
    registry.cacheTurns("sess-1", turns);
    expect(registry.sessionTurnsCache.get("sess-1")).toBe(turns);
  });

  it("sessionRunningMap 为响应式 Map（可驱动视图）", () => {
    const registry = useSessionRunRegistry(getActiveSessionId);
    // reactive 包装：可 set/get，行为同 Map（此处断言其数据面即可）
    registry.sessionRunningMap.set("k", true);
    expect(registry.sessionRunningMap.get("k")).toBe(true);
    void reactive;
  });
});

describe("appendReactiveTurn 代理陷阱防线（TASK-113）", () => {
  it("返回数组内的响应式代理引用（修改经代理写入同一底层数据）", () => {
    const list = ref<MessageTurn[]>([]);
    const raw = turn("t1");
    const proxied = appendReactiveTurn(list, raw);

    // 代理引用 !== 原始对象（Vue ref 深响应包装）
    expect(proxied).not.toBe(raw);
    // 数组内取回的是代理
    expect(list.value[0]).toBe(proxied);
    // 经代理写入反映到原始对象（同一底层数据）
    proxied.content = "streamed";
    expect(raw.content).toBe("streamed");
  });
});

describe("sessionTurnsCache LRU（长会话内存预算）", () => {
  it("超过上限淘汰最久未用；当前会话与运行中会话不淘汰", () => {
    const registry = useSessionRunRegistry(getActiveSessionId);
    // 上限 4：灌 7 个会话，其中 sess-running 处于运行态
    registry.markRunning("sess-running", new AbortController());
    for (let i = 0; i < 7; i++) registry.cacheTurns(`sess-${i}`, [turn(`t-${i}`)]);
    registry.cacheTurns("sess-running", [turn("t-run")]);

    expect(registry.sessionTurnsCache.size).toBeLessThanOrEqual(4);
    // 运行中会话保留
    expect(registry.sessionTurnsCache.has("sess-running")).toBe(true);
    // 最近写入的保留、最早被淘汰
    expect(registry.sessionTurnsCache.has("sess-6")).toBe(true);
    expect(registry.sessionTurnsCache.has("sess-0")).toBe(false);
  });

  it("getCachedTurns 命中即 touch：读过的会话不会被下次写入淘汰", () => {
    const registry = useSessionRunRegistry(getActiveSessionId);
    for (let i = 0; i < 4; i++) registry.cacheTurns(`sess-${i}`, [turn(`t-${i}`)]);
    // touch sess-0（最旧），使其成为最近使用
    expect(registry.getCachedTurns("sess-0")).toBeDefined();
    registry.cacheTurns("sess-new", [turn("t-new")]);
    expect(registry.sessionTurnsCache.has("sess-0")).toBe(true);
    expect(registry.sessionTurnsCache.has("sess-1")).toBe(false); // 原本第二旧被淘汰
  });

  it("未缓存会话返回 undefined（不误建空条目）", () => {
    const registry = useSessionRunRegistry(getActiveSessionId);
    expect(registry.getCachedTurns("ghost")).toBeUndefined();
    expect(registry.sessionTurnsCache.size).toBe(0);
  });
});
