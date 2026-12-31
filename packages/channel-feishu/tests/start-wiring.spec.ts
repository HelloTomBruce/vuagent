import { describe, expect, it } from "vitest";
import { createChannelRuntime } from "../src/start.js";
import { FeishuTransport } from "../src/feishu/transport.js";
import type { FeishuClientLike, FeishuSdkLike } from "../src/feishu/transport.js";
import type { VuagentApiClient } from "../src/api-client.js";

/** fake 飞书 SDK：捕获 register 的 handler，im 调用记录在案 */
function makeFakeSdk() {
  const messages: Array<{ msg_type: string; content: string; receive_id: string }> = [];
  const patched: string[] = [];
  /** 捕获 dispatcher 注册的事件键（防「注册死键」回归：卡片回调必须挂 card.action.trigger） */
  const registeredKeys: string[] = [];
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
          patched.push(p.path.message_id);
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
        register(hs: Record<string, unknown>) {
          registeredKeys.push(...Object.keys(hs));
          // handler 由 runtime 经 transport.onMessage 注入，与 dispatcher 注册解耦
        },
      };
    } as never,
    normalizeCardAction: (event: unknown) => event as ReturnType<FeishuSdkLike["normalizeCardAction"]>,
  };
  return { sdk, messages, patched, registeredKeys };
}

/** 提取可读文本：纯文本消息取 {text}，卡片消息取 markdown 组件 content */
function renderedText(messages: Array<{ msg_type: string; content: string }>): string[] {
  return messages.flatMap((m) => {
    if (m.msg_type === "text") return [JSON.parse(m.content).text as string];
    const card = JSON.parse(m.content) as { elements?: Array<{ tag?: string; content?: string }> };
    return (card.elements ?? []).filter((e) => e.tag === "markdown").map((e) => (e.content ?? "") as string);
  });
}

const CFG = {
  baseUrl: "http://x",
  token: "t",
  allowedUserIds: ["u1"],
  feishu: { appId: "cli_x", appSecret: "s" },
  // 契约 3：IM 建会话必须配置管家落点（未配置 → 显式报错）
  steward: { workspace: "w1", mode: "steward" },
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
  const { sdk, messages, patched, registeredKeys } = makeFakeSdk();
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
  return { rt, transport, feishuEvent, cardSink, messages, patched, registeredKeys };
}

describe("channel runtime + feishu transport wiring", () => {
  it("dispatcher 注册键正确：卡片回调挂 card.action.trigger（死键回归防护）", async () => {
    const { registeredKeys } = await wire();
    expect(registeredKeys).toContain("im.message.receive_v1");
    expect(registeredKeys).toContain("card.action.trigger"); // v2 真实事件键（本次 IM 审批复现的根因）
    expect(registeredKeys).toContain("cardAction"); // 旧键兼容
  });

  it("start 后 router 文本消息产生 IM 回复", async () => {
    const { feishuEvent, messages } = await wire();
    await feishuEvent({
      message: { chat_id: "c1", chat_type: "p2p", message_type: "text", content: JSON.stringify({ text: "帮助" }) },
      sender: { sender_id: { open_id: "u1" } },
    });
    const texts = renderedText(messages);
    expect(texts.length).toBeGreaterThan(0);
    expect(texts[0]).toContain("命令清单");
    // 多行回复走 interactive 卡片 markdown 组件（消息友好度：不压成一坨纯文本）
    expect(messages[0].msg_type).toBe("interactive");
  });

  it("白名单外用户静默（不产生任何消息）", async () => {
    const { feishuEvent, messages } = await wire();
    await feishuEvent({
      message: { chat_id: "c1", chat_type: "p2p", message_type: "text", content: JSON.stringify({ text: "帮助" }) },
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
      message: { chat_id: "c1", chat_type: "p2p", message_type: "text", content: JSON.stringify({ text: "帮助" }) },
      sender: { sender_id: { open_id: "u1" } },
    });
    await rt.bridge!.tick();
    const cards = messages.filter(
      (m) => m.msg_type === "interactive" && (JSON.parse(m.content) as { elements?: Array<{ tag?: string }> }).elements?.some((e) => e.tag === "action")
    );
    expect(cards).toHaveLength(1);
    expect(JSON.parse(cards[0].content).elements.at(-1).actions).toHaveLength(2);

    // 模拟卡片按钮回调（approve）——卡片 value 载荷原样进 handleCardActionEvent
    await cardSink({
      chatId: "c1",
      messageId: "om_1",
      operator: { openId: "u1" },
      action: { value: { kind: "approval", actionId: "a9", approved: true } },
    });
    expect(resolved).toEqual([["a9", true]]);
    // 置灰 patch 已发（om_1 = 帮助回复、om_2 = 审批卡）
    expect(patched).toEqual(["om_2"]);
    // 回执文本（前一条是「帮助」的回复，回执在其后；回执单行 → 纯文本）
    const texts = renderedText(messages);
    const receipt = texts.at(-1);
    expect(receipt).toContain("已批准");

    // 幂等：二次点击不再调 API
    await cardSink({
      chatId: "c1",
      messageId: "om_1",
      operator: { openId: "u1" },
      action: { value: { kind: "approval", actionId: "a9", approved: false } },
    });
    expect(resolved).toHaveLength(1);
  });
});

describe("生命周期（契约 4：stop = 逻辑死亡，杜绝双实例双回复）", () => {
  it("stop 后文本消息与卡片回调均无应答（closed 短路）", async () => {
    const { rt, feishuEvent, cardSink, messages } = await wire();
    await feishuEvent({
      message: { chat_id: "c1", chat_type: "p2p", message_type: "text", content: JSON.stringify({ text: "帮助" }) },
      sender: { sender_id: { open_id: "u1" } },
    });
    expect(messages.length).toBeGreaterThan(0);
    const before = messages.length;

    await rt.stop(); // disable 热停 → 逻辑死亡
    await feishuEvent({
      message: { chat_id: "c1", chat_type: "p2p", message_type: "text", content: JSON.stringify({ text: "帮助" }) },
      sender: { sender_id: { open_id: "u1" } },
    });
    await cardSink({
      chatId: "c1",
      messageId: "om_1",
      operator: { openId: "u1" },
      action: { value: { kind: "approval", actionId: "a9", approved: true } },
    });
    expect(messages.length).toBe(before); // 旧实例对后续事件零应答
  });

  it("stop → start 重启后单实例应答（同一条消息只回一份）", async () => {
    const { rt, feishuEvent, messages } = await wire();
    await rt.stop();
    await rt.start(); // enable 热启（真实流程新建 runtime；同 runtime 重启覆盖 closed 复位）
    await feishuEvent({
      message: { chat_id: "c1", chat_type: "p2p", message_type: "text", content: JSON.stringify({ text: "帮助" }) },
      sender: { sender_id: { open_id: "u1" } },
    });
    const texts = renderedText(messages);
    expect(texts.length).toBe(1); // 不双回
    expect(texts[0]).toContain("命令清单");
  });

  it("stop 调用 SDK close（真断连可用时双保险）", async () => {
    const closedCalls: Array<{ force?: boolean } | undefined> = [];
    const { sdk, messages } = makeFakeSdk();
    (sdk.WSClient as unknown as () => { start: () => Promise<void>; close: (p?: { force?: boolean }) => void }) = function () {
      return {
        start: async () => {},
        close: (p?: { force?: boolean }) => void closedCalls.push(p),
      };
    } as never;
    const transport = new FeishuTransport(CFG, sdk);
    const rt = createChannelRuntime(CFG, { transport, api: makeApi(), log: () => {} });
    await rt.start();
    await rt.stop();
    expect(closedCalls).toEqual([{ force: true }]);
    void messages;
  });

  it("无 close 的旧版 SDK：stop 仅逻辑死亡不抛错", async () => {
    const { rt, messages } = await wire(); // fake SDK 无 close
    await rt.stop();
    expect(messages).toHaveLength(0);
  });
});

describe("投递语义（契约 2：去重 / 排队 / 失败回执）", () => {
  it("同一 messageId 重投只处理一次（投递去重）", async () => {
    const { feishuEvent, messages } = await wire();
    const ev = () => feishuEvent({
      message: { chat_id: "c1", chat_type: "p2p", message_type: "text", message_id: "om_dup", content: JSON.stringify({ text: "帮助" }) },
      sender: { sender_id: { open_id: "u1" } },
    });
    await ev();
    const after1 = messages.length;
    await ev(); // 同一条飞书消息重投
    expect(messages.length).toBe(after1);
    expect(after1).toBeGreaterThan(0);
  });

  it("同一会话第二条消息排队：立即回执已排队，且顺序处理", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const slowChat = async (): Promise<{ text: string; suspended: boolean }> => {
      await gate; // 挂起直到放行（两条消息共用同一 latch）
      return { text: "完成", suspended: false };
    };
    const { feishuEvent, messages } = await wire({ apiOverrides: { chat: slowChat } });
    // 第一条消息：无聚焦 → 自动建会话 → chat 挂起
    const first = feishuEvent({
      message: { chat_id: "c9", chat_type: "p2p", message_type: "text", message_id: "om_q1", content: JSON.stringify({ text: "第一条" }) },
      sender: { sender_id: { open_id: "u1" } },
    });
    await new Promise((r) => setTimeout(r, 10)); // 等第一条进入 chat
    // 第二条：应立即收到排队回执（不等第一条处理完）
    const second = feishuEvent({
      message: { chat_id: "c9", chat_type: "p2p", message_type: "text", message_id: "om_q2", content: JSON.stringify({ text: "第二条" }) },
      sender: { sender_id: { open_id: "u1" } },
    });
    await new Promise((r) => setTimeout(r, 10));
    const queued = renderedText(messages).filter((t) => t.includes("已排队"));
    expect(queued.length).toBe(1); // 排队回执立即送达
    release(); // 放行
    await Promise.all([first, second]);
    const texts = renderedText(messages).filter((t) => t === "完成");
    expect(texts.length).toBe(2); // 两条依次处理完成（不丢、不并发出错）
  });

  it("handler 抛错（server 5xx）→ 用户收到失败回执而非静默", async () => {
    const failingChat = async (): Promise<never> => {
      throw new Error("server 500");
    };
    const { feishuEvent, messages } = await wire({ apiOverrides: { chat: failingChat } });
    await feishuEvent({
      message: { chat_id: "c1", chat_type: "p2p", message_type: "text", message_id: "om_err", content: JSON.stringify({ text: "你好" }) },
      sender: { sender_id: { open_id: "u1" } },
    });
    const last = renderedText(messages).at(-1);
    expect(last).toContain("处理失败");
    expect(last).toContain("server 500");
  });
});

describe("聚焦持久化接线（契约 3）", () => {
  it("initialFocus 恢复 + 首次聚焦即触发 onFocusPersist（原首次必丢已修）", async () => {
    const { sdk, messages } = makeFakeSdk();
    const persist: Array<[string, string]> = [];
    const transport = new FeishuTransport(CFG, sdk);
    const rt = createChannelRuntime(CFG, {
      transport,
      api: makeApi(),
      log: () => {},
      initialFocus: { c1: "s1" },
      onFocusPersist: (chatId, sessionId) => persist.push([chatId, sessionId]),
    });
    await rt.start();
    // 恢复的聚焦直接生效：无「未聚焦」引导，第一条文本进 s1
    void (transport as unknown as { handleMessageEvent: (d: unknown) => Promise<void> }).handleMessageEvent({
      message: { chat_id: "c1", chat_type: "p2p", message_type: "text", content: JSON.stringify({ text: "继续" }) },
      sender: { sender_id: { open_id: "u1" } },
    });
    // 新 chatId 的首次聚焦（开口即对话）→ onFocusPersist 在回调外顶层接线，首拍即触发
    await (transport as unknown as { handleMessageEvent: (d: unknown) => Promise<void> }).handleMessageEvent({
      message: { chat_id: "c2", message_type: "text", content: JSON.stringify({ text: "你好" }) },
      sender: { sender_id: { open_id: "u1" } },
    });
    await new Promise((r) => setTimeout(r, 10));
    expect(persist).toContainEqual(["c2", "s1"]); // 首次聚焦即持久化（此前首拍丢失）
    void messages;
  });
});

describe("开 turn ack（契约 5）", () => {
  it("chat 发出即回 ack（不等 turn 结束），turn 完成后回结论", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const slowChat = async (): Promise<{ text: string; suspended: boolean }> => {
      await gate;
      return { text: "结论来了", suspended: false };
    };
    const { feishuEvent, messages } = await wire({ apiOverrides: { chat: slowChat } });
    const p = feishuEvent({
      message: { chat_id: "c1", chat_type: "p2p", message_type: "text", content: JSON.stringify({ text: "跑个任务" }) },
      sender: { sender_id: { open_id: "u1" } },
    });
    await new Promise((r) => setTimeout(r, 15));
    // turn 未结束，ack 已到
    const ack = renderedText(messages).find((t) => t.includes("已收到，会话开跑中"));
    expect(ack).toBeTruthy();
    release();
    await p;
    expect(renderedText(messages).some((t) => t === "结论来了")).toBe(true);
  });

  it("快命令（帮助）不触发 ack", async () => {
    const { feishuEvent, messages } = await wire();
    await feishuEvent({
      message: { chat_id: "c1", chat_type: "p2p", message_type: "text", content: JSON.stringify({ text: "帮助" }) },
      sender: { sender_id: { open_id: "u1" } },
    });
    expect(renderedText(messages).some((t) => t.includes("开跑中"))).toBe(false);
  });
});

describe("回复渲染（消息友好度：多行走卡片 markdown，短句走纯文本，失败降级）", () => {
  it("短单行（ack/回执）仍是纯文本；多行走 interactive 卡片 markdown 组件", async () => {
    const { feishuEvent, messages } = await wire();
    await feishuEvent({
      message: { chat_id: "c1", chat_type: "p2p", message_type: "text", content: JSON.stringify({ text: "帮助" }) },
      sender: { sender_id: { open_id: "u1" } },
    });
    const help = messages[0];
    expect(help.msg_type).toBe("interactive");
    expect((JSON.parse(help.content) as { elements: Array<{ tag: string; content: string }> }).elements[0].tag).toBe("markdown");
  });

  it("卡片发送被拒 → 降级纯文本，消息不丢", async () => {
    const { sdk } = makeFakeSdk();
    // 第一次 create（卡片）抛错，第二次（降级文本）成功
    let calls = 0;
    (sdk.Client as unknown as () => FeishuClientLike) = function () {
      return {
        im: {
          message: {
            create: (async (p: { data: { msg_type: string } }) => {
              calls++;
              if (p.data.msg_type === "interactive") throw new Error("card rejected");
              return { data: { message_id: "om_f" } };
            }) as never,
            patch: (async () => {}) as never,
          },
        },
      } as unknown as FeishuClientLike;
    } as never;
    const transport = new FeishuTransport(CFG, sdk);
    const rt = createChannelRuntime(CFG, { transport, api: makeApi(), log: () => {} });
    await rt.start();
    await (transport as unknown as { handleMessageEvent: (d: unknown) => Promise<void> }).handleMessageEvent({
      message: { chat_id: "c1", chat_type: "p2p", message_type: "text", content: JSON.stringify({ text: "帮助" }) },
      sender: { sender_id: { open_id: "u1" } },
    });
    expect(calls).toBeGreaterThanOrEqual(2);
    void rt;
  });
});

describe("审批卡推送目标只接受单聊（安全：群聊不收含 bash 命令的审批卡）", () => {
  it("群聊消息不学习为推送目标；单聊才学", async () => {
    const { rt, feishuEvent, messages } = await wire({
      apiOverrides: {
        listSuspended: async () => [
          { actionId: "a1", toolName: "bash_run", args: { command: "rm x" }, sessionId: "s1", createdAt: 1 },
        ],
      },
    });
    // 群聊消息（chat_type: group）
    await feishuEvent({
      message: { chat_id: "group_9", chat_type: "group", message_type: "text", content: JSON.stringify({ text: "帮助" }) },
      sender: { sender_id: { open_id: "u1" } },
    });
    await rt.bridge!.tick();
    expect(rt.adminChatIds.size).toBe(0); // 群聊不学目标
    expect(messages.filter((m) => m.msg_type === "interactive" && (JSON.parse(m.content) as { elements?: Array<{ tag?: string }> }).elements?.some((e) => e.tag === "action"))).toHaveLength(0);

    // 单聊消息 → 学习 → 补推
    await feishuEvent({
      message: { chat_id: "dm_1", chat_type: "p2p", message_type: "text", content: JSON.stringify({ text: "帮助" }) },
      sender: { sender_id: { open_id: "u1" } },
    });
    await rt.bridge!.tick();
    expect(rt.adminChatIds.has("dm_1")).toBe(true);
    expect(messages.filter((m) => m.msg_type === "interactive" && (JSON.parse(m.content) as { elements?: Array<{ tag?: string }> }).elements?.some((e) => e.tag === "action"))).toHaveLength(1);
  });

  it("chat_type 缺失（旧 SDK/事件形态）：fail-closed 不学目标", async () => {
    const { rt, feishuEvent } = await wire();
    await feishuEvent({
      message: { chat_id: "c_x", message_type: "text", content: JSON.stringify({ text: "帮助" }) },
      sender: { sender_id: { open_id: "u1" } },
    });
    expect(rt.adminChatIds.size).toBe(0);
  });
});
