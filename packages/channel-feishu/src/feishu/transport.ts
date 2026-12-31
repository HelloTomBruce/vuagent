/**
 * 飞书传输壳：WSClient 长连接 + EventDispatcher 收消息/卡片回调 + im.message
 * 收发与 patch（卡片置灰）。SDK 依赖只存在于本目录（design D2 包隔离）。
 *
 * SDK 实例可注入（测试用 fake），生产路径 createDefaultFeishuSdk()。
 */

import { approvalCardJson, resolvedCardJson } from "./cards.js";
import type * as LarkSdk from "@larksuiteoapi/node-sdk";
import type { ChannelConfig, ChannelTransport, ImMessage, ImReply, ApprovalCardData, ApprovalResolution } from "../types.js";


/** 消息事件最小形状（im.message.receive_v1） */
export interface FeishuMessageEvent {
  message: {
    chat_id: string;
    /** 会话形态：p2p 单聊 / group 群聊（审批卡推送目标只接受 p2p，安全口径） */
    chat_type?: "p2p" | "group";
    message_type: string;
    content: string;
    /** 飞书消息 id（投递去重键；旧版 SDK/事件缺失时不参与去重） */
    message_id?: string;
    mentions?: Array<{ key: string }>;
  };
  sender?: { sender_id?: { open_id?: string } };
}

/**
 * 卡片按钮回调事件（SDK normalizeCardAction 归一后的形状，对照
 * SDK 类型 CardActionEvent：顶层驼峰 chatId/messageId + operator.openId）。
 * 注意：不是 raw 事件形状（raw 是 context.open_chat_id / operator.open_id——
 * 此前代码按 raw 形状解析归一化结果，白名单恒 fail-closed）。
 */
export interface FeishuCardActionEvent {
  chatId?: string;
  messageId?: string;
  operator?: { openId?: string };
  action?: { value?: unknown };
}

/** 对 SDK 的最小接口约束（便于测试注入 fake） */
export interface FeishuSdkLike {
  Client: new (cfg: { appId: string; appSecret: string }) => FeishuClientLike;
  WSClient: new (cfg: { appId: string; appSecret: string }) => FeishuWsLike;
  EventDispatcher: new (cfg?: { verificationToken?: string }) => {
    register(handlers: Record<string, unknown>): unknown;
  };
  normalizeCardAction(event: unknown): FeishuCardActionEvent | null;
}

/** WSClient 最小面：1.78 有 close({force})（真断连）；无 close 的版本走逻辑死亡兜底 */
export interface FeishuWsLike {
  start(p: { eventDispatcher: unknown }): Promise<void>;
  close?(p?: { force?: boolean }): void;
}

/* ---------------------------------------------------------------------------
 * SDK 签名编译期防漂移（此前三个生产断线的根源：手写最小接口 + fake 自证，
 * 真实 SDK 签名漂移静默炸——card.action.trigger 死键 / normalizeCardAction
 * 归一化形状 / im.message.patch 参数位）。以下断言让真实 SDK 类型漂移变成
 * 编译红灯：我们的调用形状必须仍可赋给真实签名。
 * ------------------------------------------------------------------------- */
type RealMessageApi = InstanceType<typeof LarkSdk.Client>["im"]["message"];
/** WSClient.start：真实签名仍须接收 eventDispatcher 入参（存在性/键名防漂移） */
type _WsStartOk = Parameters<InstanceType<typeof LarkSdk.WSClient>["start"]>[0] extends {
  eventDispatcher: unknown;
}
  ? true
  : never;
/** normalizeCardAction：返回形状必须仍带 chatId/operator.openId/action.value（归一化口径） */
type _NormalizeOk = NonNullable<ReturnType<typeof LarkSdk.normalizeCardAction>> extends {
  chatId: string;
  operator: { openId: string };
  action: { value: unknown };
}
  ? true
  : never;
export const _sdkShapeGuards: [_WsStartOk, _NormalizeOk] = [true, true];


export interface FeishuClientLike {
  im: {
    message: {
      /**
       * 签名直连真实 SDK 参数类型（C3：接口即对账——SDK 升级漂移 payload 形状
       * 在此定义处即报红，fake 与生产调用一并被迫对齐，不再有「手写形状自证」）。
       */
      create(p: NonNullable<Parameters<RealMessageApi["create"]>[0]>): Promise<{
        data?: { message_id?: string };
      }>;
      /** SDK 真实签名：message_id 在 path（此前误写 params，置灰必然失败） */
      patch(p: NonNullable<Parameters<RealMessageApi["patch"]>[0]>): Promise<unknown>;
    };
  };
}

type MessageHandler = (msg: ImMessage) => Promise<ImReply[]>;

/**
 * 短回复阈值（sendReply 分流依据）：单行 ≤60 字符的 ack/回执/告警用纯文本
 * 即可（气泡形态更轻），多行或长文才值得一张卡片。无换行是硬条件——
 * 多行纯文本在飞书会被压成一坨，必须走 markdown 组件。
 */
const SHORT_REPLY_MAX_CHARS = 60;
function isShortReply(text: string): boolean {
  return !text.includes("\n") && text.length <= SHORT_REPLY_MAX_CHARS;
}

export class FeishuTransport implements ChannelTransport {
  private client: FeishuClientLike;
  private ws: FeishuWsLike;
  private dispatcher: { register(handlers: Record<string, unknown>): unknown };
  private handler: MessageHandler | null = null;
  /**
   * 逻辑死亡标志（im-channel-reliability-plan.md 契约 4）：stop() 置位后
   * 所有事件入口短路——旧实例即便连接未断也不再应答，杜绝 disable/enable
   * 双实例双回复。SDK close 可用时同时真断连（1.78 已有）。
   */
  private closed = false;
  /** 已记录过拒收日志的 userId（去噪；白名单更新后 reset 由 enable 热启重建实例自然清零） */
  private rejectedOnce = new Set<string>();
  /**
   * 投递去重（契约 2）：WS 重连/服务端重投时同一 messageId 只处理一次。
   * Map 按插入序天然 LRU，超容量淘汰最旧。
   */
  private seenMessageIds = new Map<string, true>();
  private static MAX_SEEN_MESSAGE_IDS = 2000;

  constructor(
    private cfg: ChannelConfig,
    private sdk: FeishuSdkLike
  ) {
    this.client = new sdk.Client({ appId: cfg.feishu.appId, appSecret: cfg.feishu.appSecret });
    this.ws = new sdk.WSClient({ appId: cfg.feishu.appId, appSecret: cfg.feishu.appSecret });
    this.dispatcher = new sdk.EventDispatcher({});
  }

  onMessage(handler: MessageHandler): void {
    // 文本消息与卡片按钮回调共用此入口（卡片回调归一为带 action 的 ImMessage）
    this.handler = handler;
  }

  async start(): Promise<void> {
    this.closed = false;
    this.dispatcher.register({
      "im.message.receive_v1": async (data: FeishuMessageEvent) => {
        await this.handleMessageEvent(data);
      },
      // 卡片按钮回调：v2 事件键为 card.action.trigger（SDK dispatcher 按此键分发，
      // 注册错键 = 回调落空 → 飞书端弹「出错了，请稍后再试」且本地日志
      // "no card.action.trigger handle"——即本次 IM 审批复现的根因）
      "card.action.trigger": async (event: unknown) => {
        return await this.handleCardActionEvent(event);
      },
      // 兼容旧键（老版本 SDK / webhook 形态曾用裸 cardAction）
      cardAction: async (event: unknown) => {
        return await this.handleCardActionEvent(event);
      },
    });
    await this.ws.start({ eventDispatcher: this.dispatcher });
    console.log("[channel] 飞书 WS 长连接已建立（等待事件）");
  }

  async stop(): Promise<void> {
    // 契约 4：逻辑死亡优先（不依赖连接是否真断），SDK 提供则同时真断连。
    this.closed = true;
    this.handler = null;
    // 会话级缓存随停清空（重启同实例不沿用旧去重/卡片态）
    this.seenMessageIds.clear();
    this.sentCards.clear();
    this.rejectedOnce.clear();
    try {
      this.ws.close?.({ force: true });
    } catch {
      // close 失败不致命：closed 标志已保证不再应答
    }
  }

  private async handleMessageEvent(data: FeishuMessageEvent): Promise<void> {
    if (this.closed || !this.handler || data.message?.message_type !== "text") return;
    // 投递去重（契约 2）：同一条飞书消息（重连/重投）只处理一次
    const messageId = data.message.message_id;
    if (messageId) {
      if (this.seenMessageIds.has(messageId)) return;
      this.seenMessageIds.set(messageId, true);
      if (this.seenMessageIds.size > FeishuTransport.MAX_SEEN_MESSAGE_IDS) {
        const oldest = this.seenMessageIds.keys().next().value;
        if (oldest !== undefined) this.seenMessageIds.delete(oldest);
      }
    }
    const userId = data.sender?.sender_id?.open_id ?? "";
    if (!this.cfg.allowedUserIds.includes(userId)) {
      // fail-closed 静默拒收（不回执）；每个未知用户只记一次（去噪 + 方便管理员
      // 把自己的 Open ID 补进白名单——否则永远查不到自己的 ID）
      if (!this.rejectedOnce.has(userId)) {
        this.rejectedOnce.add(userId);
        console.log(`[channel] 拒收白名单外消息: userId=${userId} chatId=${data.message.chat_id}`);
      }
      return;
    }
    let text = "";
    try {
      text = String(JSON.parse(data.message.content)?.text ?? "");
    } catch {
      return;
    }
    // 剥离 @机器人 mention 占位（如「@_user_1 你好」→「你好」）
    for (const m of data.message.mentions ?? []) {
      text = text.replaceAll(m.key, "").trim();
    }
    if (!text) return;
    // 异常兜底（契约 2）：handler 抛出（如 server 5xx 的 ApiError）时用户不再静默失联
    let replies: ImReply[];
    try {
      replies = await this.handler({
        userId,
        chatId: data.message.chat_id,
        chatType: data.message.chat_type,
        text,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await this.sendReply(
        data.message.chat_id,
        `⚠️ 处理失败：${message}\n可稍后重试；持续失败请检查 server 是否可达。`,
      );
      return;
    }
    for (const r of replies) {
      if (r.kind === "text" && r.text) await this.sendReply(data.message.chat_id, r.text);
    }
  }

  private async handleCardActionEvent(event: unknown): Promise<Record<string, unknown>> {
    if (this.closed) return {};
    const evt = this.sdk.normalizeCardAction(event);
    if (!evt) return {};
    const value = evt.action?.value as { kind?: string; actionId?: string; approved?: boolean; note?: string } | undefined;
    const userId = evt.operator?.openId ?? "";
    if (value?.kind !== "approval" || !value.actionId) return {};
    if (!this.cfg.allowedUserIds.includes(userId)) return { toast: { type: "error", content: "无权限" } };
    const msg: ImMessage = {
      userId,
      chatId: evt.chatId ?? "",
      text: "",
      action: { kind: "approval", actionId: value.actionId, approved: value.approved === true, note: value.note },
    };
    // 与文本消息同一入口（router/bridge 处置）；回执文本发回卡片所在会话
    // 异常兜底（契约 2）：卡片回调处置失败要有回执，不能 unhandled rejection
    let replies: ImReply[] = [];
    try {
      replies = (await this.handler?.(msg)) ?? [];
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await this.sendReply(msg.chatId, `⚠️ 审批处置失败：${message}`);
      return {};
    }
    for (const r of replies ?? []) {
      if (r.kind === "text" && r.text && msg.chatId) await this.sendReply(msg.chatId, r.text);
    }
    return {};
  }

  /**
   * 回复渲染（消息友好度）：短单行走纯文本；
   * 多行/长文（命令清单、会话列表、agent markdown 回复）走 interactive 卡片的
   * markdown 组件——飞书会渲染标题加粗/列表/代码块，而不是压成一坨纯文本。
   * 卡片发送失败（如组件不支持的语法被拒）自动降级纯文本，不丢消息。
   */
  async sendReply(chatId: string, text: string): Promise<void> {
    if (isShortReply(text)) {
      await this.sendText(chatId, text);
      return;
    }
    try {
      await this.client.im.message.create({
        params: { receive_id_type: "chat_id" },
        data: {
          receive_id: chatId,
          msg_type: "interactive",
          content: JSON.stringify({
            config: { wide_screen_mode: true },
            elements: [{ tag: "markdown", content: text }],
          }),
        },
      });
    } catch {
      await this.sendText(chatId, text).catch(() => {}); // 降级：卡片被拒也必须把消息送到
    }
  }

  async sendText(chatId: string, text: string): Promise<void> {
    await this.client.im.message.create({
      params: { receive_id_type: "chat_id" },
      data: { receive_id: chatId, msg_type: "text", content: JSON.stringify({ text }) },
    });
  }

  async sendApprovalCard(chatId: string, card: ApprovalCardData): Promise<string | undefined> {
    const res = await this.client.im.message.create({
      params: { receive_id_type: "chat_id" },
      data: { receive_id: chatId, msg_type: "interactive", content: approvalCardJson(card) },
    });
    const messageId = res.data?.message_id;
    if (messageId) this.trackCard(messageId, card);
    return messageId;
  }

  async updateApprovalCardAsResolved(messageId: string | undefined, r: ApprovalResolution): Promise<void> {
    // messageId 缺失（推卡时失败）无从 patch——跳过；幂等兜底在 bridge.resolve
    if (!messageId) return;
    const tracked = this.sentCards.get(messageId);
    await this.client.im.message.patch({
      path: { message_id: messageId },
      data: { content: tracked ? resolvedCardJson(tracked, r) : JSON.stringify({}) },
    });
    // 有界（评审 R3）：置灰完成即出册——卡片已终态，重建素材不再需要
    this.sentCards.delete(messageId);
  }

  /** messageId → 卡片数据（置灰时需要重建卡片 JSON）；超上限淘汰最旧（有界） */
  readonly sentCards = new Map<string, ApprovalCardData>();
  private static MAX_SENT_CARDS = 200;

  private trackCard(messageId: string, card: ApprovalCardData): void {
    this.sentCards.set(messageId, card);
    if (this.sentCards.size > FeishuTransport.MAX_SENT_CARDS) {
      const oldest = this.sentCards.keys().next().value;
      if (oldest !== undefined) this.sentCards.delete(oldest);
    }
  }
}
