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

  it("resolve 时 server 拒绝 → 仍置灰且返回 false", async () => {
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
