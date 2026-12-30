import { describe, expect, it } from "vitest";
import { createChannelRuntime } from "../src/start.js";
import { FeishuTransport } from "../src/feishu/transport.js";
import type { FeishuClientLike, FeishuSdkLike } from "../src/feishu/transport.js";
import type { VuagentApiClient } from "../src/api-client.js";

/** fake 飞书 SDK：捕获 register 的 handler，im 调用记录在案 */
function makeFakeSdk() {
  const messages: Array<{ msg_type: string; content: string; receive_id: string }> = [];
  const patched: string[] = [];
  let seq = 0;
  const client: FeishuClientLike = {
    im: {
      message: {
        create: async (p) => {
          messages.push({
            msg_type: p.data.msg_type,
            content: p.data.content,
            receive_id: p.data.receive_id,
          });
          return { data: { message_id: `om_${++seq}` } };
        },
        patch: async (p) => {
          patched.push(p.params.message_id);
          return {};
        },
      },
    },
  };
  const sdk: FeishuSdkLike = {
    Client: function () {
      return client;
    } as never,
    WSClient: function () {
      return { start: async () => {} };
    } as never,
    EventDispatcher: function () {
      return {
        register(_hs: Record<string, unknown>) {
          // handler 由 runtime 经 transport.onMessage 注入，与 dispatcher 注册解耦
        },
      };
    } as never,
    normalizeCardAction: (event: unknown) => event as ReturnType<FeishuSdkLike["normalizeCardAction"]>,
  };
  return { sdk, messages, patched };
}

const CFG = {
  baseUrl: "http://x",
  token: "t",
  allowedUserIds: ["u1"],
  feishu: { appId: "cli_x", appSecret: "s" },
};

function makeApi(overrides: Record<string, unknown> = {}): VuagentApiClient {
  const base = {
    listWorkspaces: async () => [{ id: "w1", name: "demo", rootPath: "/tmp" }],
    listSessions: async () => [{ id: "s1", title: "修 bug", workspaceId: "w1", updatedAt: 1 }],
    createSession: async () => ({ id: "s1", title: "修 bug", workspaceId: "w1" }),
    getSession: async () => ({ id: "s1", title: "修 bug", workspaceId: "w1" }),
    abortSession: async () => undefined,
    sessionCost: async () => ({}),
    listSuspended: async () => [],
    chat: async () => ({ text: "完成", suspended: false }),
    resolveAction: async () => undefined,
    streamSession: async () => async () => {},
  };
  return Object.assign({}, base, overrides) as unknown as VuagentApiClient;
}

/** 组装 runtime：注入 fake sdk transport + fake api，返回飞书事件入口与快照 */
async function wire(opts?: { apiOverrides?: Record<string, unknown> }) {
  const { sdk, messages, patched } = makeFakeSdk();
  const api = makeApi(opts?.apiOverrides);
  const transport = new FeishuTransport(CFG, sdk);
  const rt = createChannelRuntime(CFG, { transport, api, log: () => {} });
  await rt.start();
  // 飞书事件入口 = transport 私有 handleMessageEvent（真实管道：白名单→mention 剥离→router→sendText）
  const feishuEvent = (data: unknown) =>
    (transport as unknown as { handleMessageEvent: (d: unknown) => Promise<void> }).handleMessageEvent(data);
  // 卡片按钮回调入口 = transport 私有 handleCardActionEvent（与文本消息共用 handler）
  const cardSink = (raw: unknown) =>
    (transport as unknown as { handleCardActionEvent: (e: unknown) => Promise<Record<string, unknown>> }).handleCardActionEvent(raw);
  return { rt, transport, feishuEvent, cardSink, messages, patched };
}

describe("channel runtime + feishu transport wiring", () => {
  it("start 后 router 文本消息产生 IM 回复", async () => {
    const { feishuEvent, messages } = await wire();
    await feishuEvent({
      message: { chat_id: "c1", message_type: "text", content: JSON.stringify({ text: "帮助" }) },
      sender: { sender_id: { open_id: "u1" } },
    });
    const texts = messages.filter((m) => m.msg_type === "text");
    expect(texts.length).toBeGreaterThan(0);
    expect(JSON.parse(texts[0].content).text).toContain("命令清单");
  });

  it("白名单外用户静默（不产生任何消息）", async () => {
    const { feishuEvent, messages } = await wire();
    await feishuEvent({
      message: { chat_id: "c1", message_type: "text", content: JSON.stringify({ text: "帮助" }) },
      sender: { sender_id: { open_id: "intruder" } },
    });
    expect(messages).toHaveLength(0);
  });

  it("桥轮询挂起 → 推审批卡（目标晚到也补推）；卡片回调 → 处置 + 置灰 + 幂等", async () => {
    const resolved: Array<[string, boolean]> = [];
    const { rt, feishuEvent, cardSink, messages, patched } = await wire({
      apiOverrides: {
        listSuspended: async () => [
          { actionId: "a9", toolName: "bash_run", args: { command: "rm x" }, sessionId: "s1", createdAt: 1 },
        ],
        resolveAction: async (id: string, ok: boolean) => void resolved.push([id, ok]),
      },
    });
    // 挂起先于管理员首条消息被发现：首拍无目标 → 登记但未推
    expect(messages.filter((m) => m.msg_type === "interactive")).toHaveLength(0);

    // 管理员发首条消息 → 学习 chatId → 桥下一拍补推
    await feishuEvent({
      message: { chat_id: "c1", message_type: "text", content: JSON.stringify({ text: "帮助" }) },
      sender: { sender_id: { open_id: "u1" } },
    });
    await rt.bridge!.tick();
    const cards = messages.filter((m) => m.msg_type === "interactive");
    expect(cards).toHaveLength(1);
    expect(JSON.parse(cards[0].content).elements.at(-1).actions).toHaveLength(2);

    // 模拟卡片按钮回调（approve）——卡片 value 载荷原样进 handleCardActionEvent
    await cardSink({
      context: { open_message_id: "om_1", open_chat_id: "c1" },
      operator: { open_id: "u1" },
      action: { value: { kind: "approval", actionId: "a9", approved: true } },
    });
    expect(resolved).toEqual([["a9", true]]);
    // 置灰 patch 已发（om_1 = 帮助回复、om_2 = 审批卡）
    expect(patched).toEqual(["om_2"]);
    // 回执文本（前一条是「帮助」的回复，回执在其后）
    const texts = messages.filter((m) => m.msg_type === "text");
    const receipt = texts.at(-1);
    expect(receipt && JSON.parse(receipt.content).text).toContain("已批准");

    // 幂等：二次点击不再调 API
    await cardSink({
      context: { open_message_id: "om_1", open_chat_id: "c1" },
      operator: { open_id: "u1" },
      action: { value: { kind: "approval", actionId: "a9", approved: false } },
    });
    expect(resolved).toHaveLength(1);
  });
});
