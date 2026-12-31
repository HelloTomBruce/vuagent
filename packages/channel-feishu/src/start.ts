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
import type { ChannelConfig, ChannelTransport, ImMessage, ImReply } from "./types.js";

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

  // 单聊 chatId 集合：审批卡推送目标只接受 p2p（群聊收到含 bash 命令/路径的
  // 审批摘要 = 信息泄漏；chat_type 缺失时 fail-closed 不学目标）
  const p2pChats = new Set<string>();
  function learnApprovalTarget(chatId: string): void {
    if (!p2pChats.has(chatId)) return;
    if (adminChatIds.has(chatId)) return;
    adminChatIds.add(chatId);
    log(`[channel] 审批卡推送目标: ${chatId}（单聊）`);
  }
  /** runtime 生命周期：stop 后所有在途订阅退避/回填全部短路（M5） */
  let disposed = false;
  /** 每会话订阅代际（C1）：快速「聚焦→切走→切回」时旧订阅的未决回填作废 */
  const subGeneration = new Map<string, number>();
  /** 聚焦会话流订阅（含断线重试：SSE 断开 → 退避重订，进展数据不再静默过期） */
  function subscribeSession(sessionId: string): void {
    const state = new SessionState();
    router.sessionStates.set(sessionId, state);
    const gen = (subGeneration.get(sessionId) ?? 0) + 1;
    subGeneration.set(sessionId, gen);
    let attempts = 0;
    const attempt = () => {
      if (disposed || subGeneration.get(sessionId) !== gen) return; // runtime 已停 / 已被新订阅取代
      void api
        .streamSession(sessionId, (ev) => state.observe(ev))
        .then((stop) => {
          if (disposed || subGeneration.get(sessionId) !== gen) {
            stop(); // 迟到的订阅：立即释放，不写回 stopStreamers（防旧流泄漏/双流）
            return;
          }
          attempts = 0; // 成功后重置退避
          stopStreamers.set(sessionId, stop);
        })
        .catch((err) => {
          if (disposed || subGeneration.get(sessionId) !== gen) return;
          if (attempts >= 3) {
            log(`[channel] stream 订阅放弃（进展数据停更）：${err}`);
            return;
          }
          const backoff = [1000, 2000, 4000][attempts] ?? 4000;
          attempts++;
          setTimeout(attempt, backoff);
        });
    };
    attempt();
  }
  // 聚焦指针恢复（P1-b：重启不丢 IM 聚焦）
  router.initialFocus = opts?.initialFocus;
  router.loadFocus();
  // 持久化回调顶层接线（契约 3：原写在 onFocusChange 回调内部导致首次聚焦必丢）
  router.onFocusPersist = opts?.onFocusPersist;
  // 开 turn ack（契约 5）：chat 发出即回执，长 turn 不再沉默
  router.onTurnAck = (chatId) => {
    void transport.sendText(chatId, "✅ 已收到，会话开跑中…（完成后自动回复）").catch(() => {});
  };
  // 聚焦变化 → 建立会话流订阅喂 SessionState（进展/产出数据源）+ 学习管理员 chatId
  router.onFocusChange = (chatId, sessionId) => {
    learnApprovalTarget(chatId);
    stopStreamers.get(sessionId)?.();
    subscribeSession(sessionId);
    evictOldestIfNeeded();
  };

  /**
   * per-chatId 串行队列（契约 2）：同一会话（chatId）的消息顺序处理，不同会话并发。
   * 排队中的第二条消息立即回执「已排队」，消除长 turn 期间的沉默体感。
   */
  const chatQueues = new Map<string, Promise<ImReply[]>>();
  /**
   * busy 判定并入队列同步段（C2）：进入即同步 add、链尾 finally 同步 delete——
   * 不再依赖「await 返回后的清理与 finally 同属一个微任务批」的时序细节。
   */
  const busyChats = new Set<string>();
  function serializeByChat(chatId: string, run: () => Promise<ImReply[]>): Promise<ImReply[]> {
    const prev = chatQueues.get(chatId) ?? Promise.resolve([] as ImReply[]);
    busyChats.add(chatId); // 同步段：排队判定即刻可见
    const next = prev
      .catch(() => [] as ImReply[])
      .then(() => run())
      .finally(() => {
        // 队尾回收：自己就是链尾时删除队列项与 busy 标记（同一同步段，无窗口）
        if (chatQueues.get(chatId) === next) {
          chatQueues.delete(chatId);
          busyChats.delete(chatId);
        }
      });
    chatQueues.set(chatId, next);
    return next;
  }

  const onTransportMessage = async (msg: ImMessage): Promise<ImReply[]> => {
    // 审批卡按钮回调走 bridge（幂等处置 + 置灰），普通消息走 router
    if (msg.action?.kind === "approval") {
      const r = bridge
        ? await bridge.resolve(msg.action.actionId, msg.action.approved, msg.action.note)
        : { handled: false, message: "审批桥未就绪" };
      return [{ kind: "text", text: r.message ?? "已处置。" }];
    }
    // 管理员聊天自动学习为审批卡推送目标（仅单聊；fail-closed：chat_type 缺失不学）
    if (msg.chatType === "p2p") p2pChats.add(msg.chatId);
    learnApprovalTarget(msg.chatId);
    // 排队回执（契约 2）：前面还有在途消息时立即告知（不等处理完）；
    // busy 标记由 serializeByChat 同步段统一管理
    const queued = busyChats.has(msg.chatId);
    if (queued) {
      void transport
        .sendText(msg.chatId, "⏳ 前一条消息还在处理中，本条已排队（处理完会依次回复）。")
        .catch(() => {});
    }
    return serializeByChat(msg.chatId, () => router.handle(msg));
  };
  // 绑定放 start() 内：stop() 会置空 handler（契约 4 逻辑死亡），
  // 重启必须重新绑定（真实 enable 流程新建 runtime+transport 也走这里）
  function bindTransport(): void {
    transport.onMessage(onTransportMessage);
  }
  bindTransport();

  return {
    adminChatIds,
    get bridge() {
      return bridge;
    },
    async start() {
      disposed = false; // 同 runtime 重启路径复位
      bridge = new ApprovalBridge(api, transport, {
        pollMs: 3000,
        targetChatIds: () => [...adminChatIds],
      });
      bindTransport();
      await transport.start();
      bridge.start();
      log("[channel] feishu channel started");
    },
    async stop() {
      disposed = true; // 在途订阅退避/回填全部短路（M5）
      bridge?.stop();
      for (const stop of stopStreamers.values()) stop();
      stopStreamers.clear();
      subGeneration.clear();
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

  // 冷启动与 enable 统一走 mgmt.startRuntime()（契约 1：owner 锁门禁先于启动；
  // 冲突时本实例不消费事件，mgmt 内部已记录并打日志）
  if (mgmt.isEnabled()) {
    await mgmt.startRuntime();
  }

  // 优雅退出释放 owner 锁（契约 1：正常 stop 清锁；崩溃残留靠 90s 心跳过期）
  for (const sig of ["SIGINT", "SIGTERM"] as const) {
    process.once(sig, () => {
      void mgmt.dispose().catch(() => {});
    });
  }
  return mgmt;
}

