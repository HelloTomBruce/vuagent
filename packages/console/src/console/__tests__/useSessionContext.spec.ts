/**
 * 上下文审视数据域（useSessionContext）：
 * - 无会话时不发请求、不残留旧状态；
 * - 快速切会话/切选中项时，慢回包必须被丢弃（历史踩坑：回包串会话覆写新状态）；
 * - 压缩后选中项消失 → 详情清空而不是指向幽灵行。
 */
import { describe, expect, it, vi, beforeEach } from "vitest";
import type { ContextGroup } from "@vuagent/ui";

const api = vi.hoisted(() => ({
  getSessionContext: vi.fn(),
  getSessionContextItem: vi.fn(),
  getSessionSystemPrompt: vi.fn(),
}));

vi.mock("../api/client", () => api);

import { useSessionContext } from "../composables/useSessionContext";

function group(id: ContextGroup["id"], items: ContextGroup["items"]): ContextGroup {
  return { id, label: id, tokens: 0, items };
}

function snapshot(sessionId: string, itemId = "system:identity") {
  return {
    sessionId,
    sampledAt: 1,
    samplingStep: 2,
    running: false,
    capacity: 128_000,
    budget: 121_600,
    used: 100,
    remaining: 121_500,
    usedSource: "reported" as const,
    parts: [],
    groups: [group("system", [{ id: itemId, label: "身份与角色", kind: "system" as const, tokens: 100, counted: true }])],
  };
}

/** 手动控制 resolve 时机的 Promise（模拟慢接口） */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

describe("useSessionContext", () => {
  beforeEach(() => {
    api.getSessionContext.mockReset();
    api.getSessionContextItem.mockReset();
    api.getSessionSystemPrompt.mockReset();
  });

  it("无会话：不发请求，状态归零", async () => {
    const ctx = useSessionContext(() => "");
    await ctx.refresh();
    expect(api.getSessionContext).not.toHaveBeenCalled();
    expect(ctx.snapshot.value).toBeNull();
    expect(ctx.emptyReason.value).toBe("no_session");
  });

  it("有会话：拉取快照并带出预算/剩余口径", async () => {
    api.getSessionContext.mockResolvedValue(snapshot("s1"));
    const ctx = useSessionContext(() => "s1");
    await ctx.refresh();
    expect(ctx.snapshot.value?.used).toBe(100);
    expect(ctx.emptyReason.value).toBe("no_history");
    expect(ctx.loading.value).toBe(false);
  });

  it("切会话竞态：先发的慢回包不覆盖后发结果", async () => {
    const slow = deferred<ReturnType<typeof snapshot> | null>();
    api.getSessionContext
      .mockReturnValueOnce(slow.promise) // 会话 A（慢）
      .mockResolvedValueOnce(snapshot("s-b")); // 会话 B（快）

    let sid = "s-a";
    const ctx = useSessionContext(() => sid);
    const first = ctx.refresh();
    sid = "s-b";
    await ctx.refresh();
    expect(ctx.snapshot.value?.sessionId).toBe("s-b");

    slow.resolve(snapshot("s-a"));
    await first;
    // A 的回包晚到，必须被丢弃
    expect(ctx.snapshot.value?.sessionId).toBe("s-b");
  });

  it("选中项：拉取正文；清空后迟到的详情回包不再落地", async () => {
    api.getSessionContext.mockResolvedValue(snapshot("s1"));
    const slowDetail = deferred<{ id: string; text: string } | null>();
    api.getSessionContextItem.mockReturnValueOnce(slowDetail.promise);

    const ctx = useSessionContext(() => "s1");
    await ctx.refresh();
    const pending = ctx.selectItem("system:identity");
    expect(ctx.selectedId.value).toBe("system:identity");

    ctx.clearSelection();
    slowDetail.resolve({ id: "system:identity", text: "迟到的正文" });
    await pending;
    expect(ctx.selectedId.value).toBeNull();
    expect(ctx.detail.value).toBeNull();
  });

  it("压缩后选中项消失：详情清空，不指向幽灵行", async () => {
    api.getSessionContext
      .mockResolvedValueOnce(snapshot("s1", "system:identity"))
      .mockResolvedValueOnce({
        ...snapshot("s1", "system:identity"),
        groups: [group("system", [])], // 压缩折叠后该块不存在了
      });
    api.getSessionContextItem.mockResolvedValue({ id: "system:identity", text: "身份" });

    const ctx = useSessionContext(() => "s1");
    await ctx.refresh();
    await ctx.selectItem("system:identity");
    expect(ctx.detail.value?.text).toBe("身份");

    await ctx.refresh();
    expect(ctx.selectedId.value).toBeNull();
    expect(ctx.detail.value).toBeNull();
  });

  it("导出快照：含 exportedAt 与分组清单；无快照返回 null", async () => {
    const ctx = useSessionContext(() => "s1");
    await ctx.refresh();
    expect(ctx.exportJson()).toBeNull();

    api.getSessionContext.mockResolvedValue(snapshot("s1"));
    await ctx.refresh();
    const parsed = JSON.parse(ctx.exportJson()!);
    expect(typeof parsed.exportedAt).toBe("string");
    expect(parsed.groups[0].items[0].id).toBe("system:identity");
  });
});
