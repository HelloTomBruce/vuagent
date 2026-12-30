/**
 * 启动接线（平台壳最后一块）：组装 飞书传输壳 + 命令路由 + 审批桥 + 会话流订阅。
 * 由管理面 enable / CLI 启动时 feature-detect 调起。
 */

import { FeishuTransport } from "./feishu/transport.js";
import { createManagement, type ManagementHandle } from "./management.js";
import { ApprovalBridge } from "./approval-bridge.js";
import { CommandRouter } from "./router.js";
import { SessionState } from "./session-state.js";
import { VuagentApiClient } from "./api-client.js";
import * as lark from "@larksuiteoapi/node-sdk";
import type { ChannelConfig, ChannelTransport } from "./types.js";

export interface ChannelRuntime {
  start(): Promise<void>;
  stop(): Promise<void>;
}

export function createChannelRuntime(
  cfg: ChannelConfig,
  opts?: {
    transport?: ChannelTransport;
    api?: VuagentApiClient;
    log?: (m: string) => void;
    /** 聚焦指针初值（来自 channels.json；重启恢复 IM 聚焦） */
    initialFocus?: Record<string, string>;
    /** 聚焦指针持久化回调（写 channels.json） */
    onFocusPersist?: (chatId: string, sessionId: string) => void;
  }
): ChannelRuntime & { adminChatIds: Set<string>; readonly bridge: ApprovalBridge | null } {
  const log = opts?.log ?? (() => {});
  const transport = opts?.transport ?? new FeishuTransport(cfg, lark as never);
  const api = opts?.api ?? new VuagentApiClient(cfg);
  const router = new CommandRouter(api, cfg);
  const adminChatIds = new Set<string>();
  const stopStreamers = new Map<string, () => void>();
  let bridge: ApprovalBridge | null = null;

  /** 聚焦会话缓存上限：超过时淘汰最早触达的会话（停订阅 + 清聚合态），
   *  防长期运行下 stopStreamers/sessionStates 无界增长（评审 Consider） */
  const MAX_TRACKED_SESSIONS = 20;
  function evictOldestIfNeeded(): void {
    while (stopStreamers.size > MAX_TRACKED_SESSIONS) {
      const oldest = stopStreamers.keys().next().value;
      if (oldest === undefined) break;
      stopStreamers.get(oldest)?.();
      stopStreamers.delete(oldest);
      router.sessionStates.delete(oldest);
    }
  }

  // 聚焦指针恢复（P1-b：重启不丢 IM 聚焦）
  router.initialFocus = opts?.initialFocus;
  router.loadFocus();
  // 聚焦变化 → 建立会话流订阅喂 SessionState（进展/产出数据源）+ 学习管理员 chatId
  router.onFocusChange = (chatId, sessionId) => {
    if (!adminChatIds.has(chatId)) {
      adminChatIds.add(chatId);
      log(`[channel] 审批卡推送目标: ${chatId}`);
    }
    router.onFocusPersist = opts?.onFocusPersist;
    stopStreamers.get(sessionId)?.();
    const state = new SessionState();
    router.sessionStates.set(sessionId, state);
    void api
      .streamSession(sessionId, (ev) => state.observe(ev))
      .then((stop) => stopStreamers.set(sessionId, stop))
      .catch((err) => log(`[channel] stream subscribe failed: ${err}`));
    evictOldestIfNeeded();
  };

  transport.onMessage(async (msg) => {
    // 审批卡按钮回调走 bridge（幂等处置 + 置灰），普通消息走 router
    if (msg.action?.kind === "approval") {
      const r = bridge
        ? await bridge.resolve(msg.action.actionId, msg.action.approved, msg.action.note)
        : { handled: false, message: "审批桥未就绪" };
      return [{ kind: "text", text: r.message ?? "已处置。" }];
    }
    // 管理员聊天自动学习为审批卡推送目标
    if (adminChatIds.size === 0) adminChatIds.add(msg.chatId);
    return router.handle(msg);
  });

  return {
    adminChatIds,
    get bridge() {
      return bridge;
    },
    async start() {
      bridge = new ApprovalBridge(api, transport, {
        pollMs: 3000,
        targetChatIds: () => [...adminChatIds],
      });
      await transport.start();
      bridge.start();
      log("[channel] feishu channel started");
    },
    async stop() {
      bridge?.stop();
      for (const stop of stopStreamers.values()) stop();
      stopStreamers.clear();
      await transport.stop();
      log("[channel] feishu channel stopped");
    },
  };
}

/** CLI 侧唯一入口：管理面就绪 + 若已启用则拉起 runtime（持有实例供 disable 热停） */
export async function bootFeishuChannel(opts?: {
  file?: string;
  env?: NodeJS.ProcessEnv;
  log?: (m: string) => void;
}): Promise<ManagementHandle> {
  const log = opts?.log ?? ((m) => console.log(m));
  const mgmt = createManagement({ file: opts?.file, env: opts?.env, log });
  let current: ChannelRuntime | null = null;

  mgmt.setRuntime({
    start: async () => {
      const cfg = mgmt.getConfig();
      if (!cfg) {
        log("[channel] feishu 未配置完整（appId/appSecret），跳过启动");
        return;
      }
      if (current) await current.stop();
      current = createChannelRuntime(cfg, { log, initialFocus: mgmt.readFocus(), onFocusPersist: (chatId, sessionId) => mgmt.saveFocus(chatId, sessionId) });
      await current.start();
    },
    stop: async () => {
      if (current) await current.stop();
      current = null;
    },
  });

  if (mgmt.isEnabled()) {
    const cfg = mgmt.getConfig();
    if (cfg) {
      current = createChannelRuntime(cfg, { log });
      await current.start().catch((err) => log(`[channel] 启动失败（检查 appId/secret 与网络）: ${err}`));
    }
  }
  return mgmt;
}

