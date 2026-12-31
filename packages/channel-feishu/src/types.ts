/**
 * Channel 适配层类型契约（平台无关——飞书/钉钉传输壳实现同一接口）。
 *
 * 独立性约束（docs/design/im-channel-design.md D2/D3）：
 * - 本包对 server 只走公开 HTTP/SSE 面（api-client.ts），不 import server 内部模块；
 * - 传输壳（feishu/）只依赖这里的抽象，共享逻辑（router/approval-bridge/digest）不感知平台。
 */

/** IM 侧入向消息（已归一，去平台差异） */
export interface ImMessage {
  /** IM 侧用户 id（allowedUserIds 白名单判定用） */
  userId: string;
  /** 会话维度：单聊为 userId，群聊为 chatId */
  chatId: string;
  /** 会话形态：单聊 p2p / 群聊 group。审批卡推送目标只接受 p2p（安全口径） */
  chatType?: "p2p" | "group";
  /** 用户输入的原始文本（已 trim） */
  text: string;
  /** 卡片回调场景可携带结构化动作（如审批按钮），普通文本消息为 undefined */
  action?: ImCardAction;
}

/** IM 交互卡片按钮回调的结构化动作（审批 approve/deny 等） */
export interface ImCardAction {
  kind: "approval";
  actionId: string;
  approved: boolean;
  note?: string;
}

/** channel 输出给 IM 的一条回复（文本或待渲染卡片） */
export interface ImReply {
  kind: "text" | "approval-card";
  /** kind=text 时的回复正文（Markdown 兼容的纯文本） */
  text?: string;
  /** kind=approval-card 时的审批卡数据 */
  card?: ApprovalCardData;
}

/** 审批卡数据（传输壳负责渲染成飞书 interactive card / 钉钉 ActionCard） */
export interface ApprovalCardData {
  actionId: string;
  sessionId?: string;
  sessionTitle?: string;
  toolName: string;
  /** 命令/参数的简短摘要（bash 取 command、fs_edit 取 path 等） */
  summary: string;
  createdAt: number;
}

/** 审批卡处置回执（更新卡片为已决状态，防重复点击） */
export interface ApprovalResolution {
  actionId: string;
  approved: boolean;
  /** 服务端拒绝/已失效等情形的原因说明 */
  message?: string;
}

/**
 * 传输壳接口：收发 IM 消息的最低抽象。
 * router 等共享逻辑只面向此接口；feishu/ 用 @larksuiteoapi/node-sdk 实现，
 * dingtalk/（P1）用 Stream Mode 实现。
 */
export interface ChannelTransport {
  start(): Promise<void>;
  stop(): Promise<void>;
  /** 注册消息处理器（文本消息 + 卡片回调都归一为 ImMessage） */
  onMessage(handler: (msg: ImMessage) => Promise<ImReply[]>): void;
  /** 发送文本回复 */
  sendText(chatId: string, text: string): Promise<void>;
  /** 发送审批卡（返回消息 id，供后续置灰更新） */
  sendApprovalCard(chatId: string, card: ApprovalCardData): Promise<string | undefined>;
  /** 把已发送的审批卡更新为已决状态 */
  updateApprovalCardAsResolved(
    messageId: string | undefined,
    r: ApprovalResolution
  ): Promise<void>;
}

/** channel 运行配置（来自 channels.json / env） */
export interface ChannelConfig {
  /** vuagent server 基址，如 http://127.0.0.1:6880 */
  baseUrl: string;
  /** server Bearer token（VUAGENT_TOKEN；自调用 REST 不豁免安全基线） */
  token?: string;
  /** IM 用户白名单；空数组 = 拒绝所有人（fail-closed） */
  allowedUserIds: string[];
  /** 飞书自建应用凭据 */
  feishu: {
    appId: string;
    appSecret: string;
  };
  /**
   * 管家落点（steward-mode-design P1-b）：IM 新建会话的归属工作区与模式。
   * workspace 传 id 或名称；缺省回落第一个工作区。mode 固定 "steward"
   * （服务端要求非 selectable 模式须带 x-vuagent-channel 头——api-client 自动携带）。
   */
  steward?: {
    workspace?: string;
    mode?: string;
  };
  /** 通道标识（自动携带 x-vuagent-channel 头；服务端据此放行非 selectable 模式建会话） */
  channelTag?: string;
}
