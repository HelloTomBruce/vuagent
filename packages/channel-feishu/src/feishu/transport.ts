/**
 * 飞书传输壳：WSClient 长连接 + EventDispatcher 收消息/卡片回调 + im.message
 * 收发与 patch（卡片置灰）。SDK 依赖只存在于本目录（design D2 包隔离）。
 *
 * SDK 实例可注入（测试用 fake），生产路径 createDefaultFeishuSdk()。
 */

import { approvalCardJson, resolvedCardJson } from "./cards.js";
import type { ChannelConfig, ChannelTransport, ImMessage, ImReply, ApprovalCardData, ApprovalResolution } from "../types.js";

/** 消息事件最小形状（im.message.receive_v1） */
export interface FeishuMessageEvent {
  message: {
    chat_id: string;
    message_type: string;
    content: string;
    mentions?: Array<{ key: string }>;
  };
  sender?: { sender_id?: { open_id?: string } };
}

/** 卡片按钮回调事件（normalizeCardAction 归一后的形状） */
export interface FeishuCardActionEvent {
  context?: { open_message_id?: string; open_chat_id?: string };
  operator?: { open_id?: string };
  action?: { value?: unknown };
}

/** 对 SDK 的最小接口约束（便于测试注入 fake） */
export interface FeishuSdkLike {
  Client: new (cfg: { appId: string; appSecret: string }) => FeishuClientLike;
  WSClient: new (cfg: { appId: string; appSecret: string }) => { start(p: { eventDispatcher: unknown }): Promise<void> };
  EventDispatcher: new (cfg?: { verificationToken?: string }) => {
    register(handlers: Record<string, unknown>): unknown;
  };
  normalizeCardAction(event: unknown): FeishuCardActionEvent | null;
}

export interface FeishuClientLike {
  im: {
    message: {
      create(p: {
        params: { receive_id_type: string };
        data: { receive_id: string; msg_type: string; content: string };
      }): Promise<{ data?: { message_id?: string } }>;
      patch(p: {
        params: { message_id: string };
        data: { content: string };
      }): Promise<unknown>;
    };
  };
}

type MessageHandler = (msg: ImMessage) => Promise<ImReply[]>;

export class FeishuTransport implements ChannelTransport {
  private client: FeishuClientLike;
  private ws: { start(p: { eventDispatcher: unknown }): Promise<void> };
  private dispatcher: { register(handlers: Record<string, unknown>): unknown };
  private handler: MessageHandler | null = null;
  /** 已记录过拒收日志的 userId（去噪；白名单更新后 reset 由 enable 热启重建实例自然清零） */
  private rejectedOnce = new Set<string>();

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
    this.dispatcher.register({
      "im.message.receive_v1": async (data: FeishuMessageEvent) => {
        await this.handleMessageEvent(data);
      },
      cardAction: async (event: unknown) => {
        return await this.handleCardActionEvent(event);
      },
    });
    await this.ws.start({ eventDispatcher: this.dispatcher });
    console.log("[channel] 飞书 WS 长连接已建立（等待事件）");
  }

  async stop(): Promise<void> {
    // WSClient 1.78 无显式 close API——长连接随进程退出回收；管理面 stop 只停轮询
  }

  private async handleMessageEvent(data: FeishuMessageEvent): Promise<void> {
    if (!this.handler || data.message?.message_type !== "text") return;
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
    const replies = await this.handler({ userId, chatId: data.message.chat_id, text });
    for (const r of replies) {
      if (r.kind === "text" && r.text) await this.sendText(data.message.chat_id, r.text);
    }
  }

  private async handleCardActionEvent(event: unknown): Promise<Record<string, unknown>> {
    const evt = this.sdk.normalizeCardAction(event);
    if (!evt) return {};
    const value = evt.action?.value as { kind?: string; actionId?: string; approved?: boolean; note?: string } | undefined;
    const userId = evt.operator?.open_id ?? "";
    if (value?.kind !== "approval" || !value.actionId) return {};
    if (!this.cfg.allowedUserIds.includes(userId)) return { toast: { type: "error", content: "无权限" } };
    const msg: ImMessage = {
      userId,
      chatId: evt.context?.open_chat_id ?? "",
      text: "",
      action: { kind: "approval", actionId: value.actionId, approved: value.approved === true, note: value.note },
    };
    // 与文本消息同一入口（router/bridge 处置）；回执文本发回卡片所在会话
    const replies = await this.handler?.(msg);
    for (const r of replies ?? []) {
      if (r.kind === "text" && r.text && msg.chatId) await this.sendText(msg.chatId, r.text);
    }
    return {};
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
    if (messageId) this.sentCards.set(messageId, card);
    return messageId;
  }

  async updateApprovalCardAsResolved(messageId: string | undefined, r: ApprovalResolution): Promise<void> {
    // messageId 缺失（推卡时失败）无从 patch——跳过；幂等兜底在 bridge.resolve
    if (!messageId) return;
    const tracked = this.sentCards.get(messageId);
    await this.client.im.message.patch({
      params: { message_id: messageId },
      data: { content: tracked ? resolvedCardJson(tracked, r) : JSON.stringify({}) },
    });
  }

  /** messageId → 卡片数据（置灰时需要重建卡片 JSON） */
  readonly sentCards = new Map<string, ApprovalCardData>();
}
