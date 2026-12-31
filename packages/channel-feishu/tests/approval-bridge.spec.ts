import { describe, expect, it, vi } from "vitest";
import { ApprovalBridge } from "../src/approval-bridge.js";
import type { VuagentApiClient } from "../src/api-client.js";
import type { ChannelTransport } from "../src/types.js";

function makeTransport() {
  const sent: Array<{ chatId: string; card: unknown }> = [];
  const updated: Array<{ messageId: string | undefined; r: unknown }> = [];
  let seq = 0;
  const t: ChannelTransport = {
    start: async () => {},
    stop: async () => {},
    onMessage: () => {},
    sendText: async () => {},
    sendApprovalCard: async (chatId, card) => {
      sent.push({ chatId, card });
      return `msg-${++seq}`;
    },
    updateApprovalCardAsResolved: async (messageId, r) => {
      updated.push({ messageId, r });
    },
  };
  return { transport: t, sent, updated };
}

function makeApi(suspended: Array<{ actionId: string; toolName: string; args: Record<string, unknown>; sessionId?: string; createdAt: number }>) {
  const resolved: Array<[string, boolean, string?]> = [];
  const api = {
    listSuspended: vi.fn(async () => suspended),
    resolveAction: async (actionId: string, approved: boolean, note?: string) => {
      resolved.push([actionId, approved, note]);
    },
  } as unknown as VuagentApiClient & { resolved: typeof resolved };
  return { api: api as VuagentApiClient, resolved };
}

const ACTION = {
  actionId: "a1",
  toolName: "bash_run",
  args: { command: "pnpm test" },
  sessionId: "s1",
  createdAt: Date.now(),
};

describe("ApprovalBridge", () => {
  it("轮询发现新挂起 → 向所有目标推卡", async () => {
    const { transport, sent } = makeTransport();
    const { api } = makeApi([ACTION]);
    const bridge = new ApprovalBridge(api, transport, { targetChatIds: ["c1", "c2"] });
    await bridge.tick();
    expect(sent).toHaveLength(2);
    expect(sent[0].chatId).toBe("c1");
    expect(bridge.trackedActionIds).toEqual(["a1"]);
  });

  it("同一挂起不重发；resolve 幂等且置灰", async () => {
    const { transport, sent, updated } = makeTransport();
    const { api, resolved } = makeApi([ACTION]);
    const bridge = new ApprovalBridge(api, transport, { targetChatIds: ["c1"] });
    await bridge.tick();
    await bridge.tick(); // 第二轮：不重发
    expect(sent).toHaveLength(1);

    const first = await bridge.resolve("a1", true);
    expect(first.handled).toBe(true);
    const second = await bridge.resolve("a1", true);
    expect(second.handled).toBe(false); // 幂等
    expect(second.message).toContain("已被处置");
    expect(resolved).toHaveLength(1);
    expect(resolved[0]).toEqual(["a1", true, undefined]);
    expect(updated).toHaveLength(1);
    expect(updated[0].messageId).toBe("msg-1");
  });

  it("挂起消失 → 标注失效回调", async () => {
    const expired: string[] = [];
    const { transport, updated } = makeTransport();
    const { api } = makeApi([ACTION]);
    const mutable = api as unknown as { listSuspended: () => Promise<unknown[]> };
    const bridge = new ApprovalBridge(api, transport, {
      targetChatIds: ["c1"],
      onExpired: (id) => expired.push(id),
    });
    await bridge.tick();
    mutable.listSuspended = async () => []; // 挂起被其他入口处置
    await bridge.tick();
    expect(expired).toEqual(["a1"]);
    expect(updated[0].r).toMatchObject({ message: expect.stringContaining("已失效") });
  });

  it("resolve 时 server 拒绝 → 仍置灰且返回 false（条目留册可重试）", async () => {
    const { transport, updated } = makeTransport();
    const api = {
      listSuspended: async () => [ACTION],
      resolveAction: async () => {
        throw new Error("action expired");
      },
    } as unknown as VuagentApiClient;
    const bridge = new ApprovalBridge(api, transport, { targetChatIds: ["c1"] });
    await bridge.tick();
    const ok = await bridge.resolve("a1", true);
    expect(ok.handled).toBe(false);
    expect(ok.message).toContain("action expired");
    expect(updated).toHaveLength(1);
    expect((updated[0].r as { message?: string }).message).toContain("action expired");
  });

  it("单目标推卡失败不影响其他目标", async () => {
    const failing: ChannelTransport = {
      ...makeTransport().transport,
      sendApprovalCard: async (chatId) => {
        if (chatId === "c1") throw new Error("send failed");
        return "msg-9";
      },
    };
    const { api } = makeApi([ACTION]);
    const bridge = new ApprovalBridge(api, failing, { targetChatIds: ["c1", "c2"] });
    await bridge.tick();
    expect(bridge.trackedActionIds).toEqual(["a1"]); // 仍入册，不重发
  });

  it("server 不可达时 tick 静默", async () => {
    const { transport } = makeTransport();
    const api = {
      listSuspended: async () => {
        throw new Error("ECONNREFUSED");
      },
    } as unknown as VuagentApiClient;
    const bridge = new ApprovalBridge(api, transport, { targetChatIds: ["c1"] });
    await expect(bridge.tick()).resolves.toBeUndefined();
  });
});

describe("审批桥健壮性（评审 R3/R4）", () => {
  it("并发双击 resolve 只调一次 API（进入即占位，check-then-act 竞态已修）", async () => {
    const calls: Array<[string, boolean]> = [];
    const release: (() => void)[] = [];
    const api = {
      listSuspended: async () => [ACTION],
      // 第一次调用挂起，制造竞态窗口
      resolveAction: async (id: string, ok: boolean) => {
        calls.push([id, ok]);
        if (calls.length === 1) await new Promise<void>((r) => release.push(r));
      },
    } as unknown as VuagentApiClient;
    const bridge = new ApprovalBridge(api, makeTransport().transport, { targetChatIds: ["c1"] });
    await bridge.tick();
    const p1 = bridge.resolve("a1", true);
    const p2 = bridge.resolve("a1", false); // 双击的第二下（可能落在第一下 await 期间）
    release[0]?.();
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(calls).toHaveLength(1); // 只有一次 API 写
    expect(r1.handled).toBe(true);
    expect(r2.handled).toBe(false); // 第二下被占位拦截
    expect(r2.message).toContain("已被处置");
  });

  it("处置后条目留册（resolved）直到从 live 列表消失才出册（M4：防滞后重推）", async () => {
    const { api } = makeApi([ACTION]);
    const bridge = new ApprovalBridge(api, makeTransport().transport, { targetChatIds: ["c1"] });
    await bridge.tick();
    await bridge.resolve("a1", true);
    // server 列表滞后窗口：仍含 a1 → 不出册（resolved 标志挡住重推）
    expect(bridge.trackedActionIds).toContain("a1");
    await bridge.tick(); // live 仍含 → 留册
    expect(bridge.trackedActionIds).toContain("a1");
    // server 列表摘除 → 下一拍出册（内存有界恢复）
    const { api: api2 } = makeApi([]);
    (bridge as unknown as { api: VuagentApiClient }).api = api2;
    await bridge.tick();
    expect(bridge.trackedActionIds).not.toContain("a1");
    const again = await bridge.resolve("a1", true);
    expect(again.handled).toBe(false);
    expect(again.message).toContain("已被处置"); // 出册后重复点击口径
  });

  it("resolve 失败 → 卡片置灰失败文案但条目留册可重试（M2：回滚不再被覆盖）", async () => {
    let fail = true;
    const api = {
      listSuspended: async () => [ACTION],
      resolveAction: async () => {
        if (fail) throw new Error("action expired");
        return undefined;
      },
    } as unknown as VuagentApiClient;
    const { transport } = makeTransport();
    const bridge = new ApprovalBridge(api, transport, { targetChatIds: ["c1"] });
    await bridge.tick();
    const first = await bridge.resolve("a1", true);
    expect(first.handled).toBe(false);
    expect(first.message).toContain("action expired");
    expect(bridge.trackedActionIds).toContain("a1"); // 留册（不再被 markResolved 出册）
    // 重试成功
    fail = false;
    const second = await bridge.resolve("a1", true);
    expect(second.handled).toBe(true);
    expect(second.message).toContain("已批准");
  });
});
