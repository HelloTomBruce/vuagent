/**
 * 包入口：只导出共享逻辑与类型。飞书传输壳（feishu/）与 CLI 接线在 P0-3/P0-4 落地；
 * 本包对 @larksuiteoapi/node-sdk 的依赖只出现在 feishu/ 子目录（P0-3 引入），
 * 保持骨架阶段零外部运行时依赖。
 */

export * from "./types.js";
export { ApiError, summarizeSuspension, VuagentApiClient } from "./api-client.js";
export type {
  SessionMeta,
  StreamEvent,
  SuspendedActionInfo,
  WorkspaceInfo,
} from "./api-client.js";
export { CommandRouter } from "./router.js";
export { ReplyDigester } from "./digest.js";
export { SessionState } from "./session-state.js";
export type { SessionObservation, RecentAction } from "./session-state.js";
export { ApprovalBridge } from "./approval-bridge.js";
export type { ApprovalBridgeOptions } from "./approval-bridge.js";
export { approvalCardJson, resolvedCardJson } from "./feishu/cards.js";
export { FeishuTransport } from "./feishu/transport.js";
export type { FeishuSdkLike } from "./feishu/transport.js";
export {
  createManagement,
  resolveChannelConfig,
  SECRET_MASK_PREFIX,
  DEFAULT_CHANNELS_FILE,
} from "./management.js";
export type { ChannelsFile, ManagementHandle } from "./management.js";
export { bootFeishuChannel, createChannelRuntime } from "./start.js";
export type { ChannelRuntime } from "./start.js";
