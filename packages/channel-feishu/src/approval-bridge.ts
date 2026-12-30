/**
 * 审批桥（design §3/D3）：轮询 GET /api/action/suspended（3s，console 通知中心
 * 同款模式）发现新挂起 → 经 transport 推审批卡到绑定的 IM 会话；卡片按钮回调
 * → api.resolveAction → 回执置灰卡片。纯逻辑层，transport 由 P0-3 飞书壳注入。
 */

import { summarizeSuspension, type VuagentApiClient } from "./api-client.js";
import type { ApprovalCardData, ChannelTransport } from "./types.js";

export interface ApprovalBridgeOptions {
  /** 轮询间隔（默认 3000ms；console 通知中心同款节奏） */
  pollMs?: number;
  /** 审批卡推送目标 chatId 列表（静态数组或动态取值——管理员单聊可能晚于启动才知） */
  targetChatIds: string[] | (() => string[]);
  /** 已从 server 挂起列表消失的动作视为终结，卡片标注「已失效」 */
  onExpired?: (actionId: string) => void;
}

interface TrackedCard {
  card: ApprovalCardData;
  /** 每个 chatId 的消息 id（多目标时逐个置灰） */
  messageIds: Map<string, string | undefined>;
  resolved: boolean;
}

export class ApprovalBridge {
  readonly #cards = new Map<string, TrackedCard>();
  #timer: ReturnType<typeof setInterval> | null = null;
  #polling = false;

  constructor(
    private api: VuagentApiClient,
    private transport: ChannelTransport,
    private opts: ApprovalBridgeOptions
  ) {}

  /** 首拍 await（调用方确定性知道已有挂起已推卡），随后进入定时轮询 */
  async start(): Promise<void> {
    if (this.#timer) return;
    await this.tick();
    this.#timer = setInterval(() => void this.tick(), this.opts.pollMs ?? 3000);
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
  }

  get trackedActionIds(): string[] {
    return [...this.#cards.keys()];
  }

  /** 轮询单拍：发现新挂起推卡；未成功推送的重试；消失的挂起标注失效。可重入保护防轮询堆叠 */
  async tick(): Promise<void> {
    if (this.#polling) return;
    this.#polling = true;
    try {
      const suspended = await this.api.listSuspended();
      const liveIds = new Set(suspended.map((a) => a.actionId));

      // 新挂起 → 推卡；已登记但 messageIds 为空（推卡时无目标/全部失败）→ 重试。
      // 场景：管理员 chatId 是首条 IM 消息后才学到的，晚于首个挂起被发现——
      // 不能因为目标晚到就永远丢卡（design §3 审批桥核心语义）。
      for (const info of suspended) {
        const tracked = this.#cards.get(info.actionId);
        if (tracked && tracked.messageIds.size > 0) continue;
        const card: ApprovalCardData = tracked?.card ?? {
          actionId: info.actionId,
          sessionId: info.sessionId,
          toolName: info.toolName,
          summary: summarizeSuspension(info),
          createdAt: info.createdAt,
        };
        const messageIds = tracked?.messageIds ?? new Map<string, string | undefined>();
        const targets =
          typeof this.opts.targetChatIds === "function" ? this.opts.targetChatIds() : this.opts.targetChatIds;
        if (targets.length === 0) {
          // 目标未知：仅登记（新挂起），下轮 tick 重试
          this.#cards.set(info.actionId, { card, messageIds, resolved: false });
          continue;
        }
        for (const chatId of targets) {
          if (messageIds.has(chatId)) continue; // 该目标已成功推过
          try {
            messageIds.set(chatId, await this.transport.sendApprovalCard(chatId, card));
          } catch {
            // 单个目标失败不影响其他目标；下轮 tick 重试该目标
          }
        }
        this.#cards.set(info.actionId, { card, messageIds, resolved: tracked?.resolved ?? false });
      }

      // 消失的挂起 → 标注失效（被 console/超时处置，而非本桥）
      for (const [actionId, tracked] of this.#cards) {
        if (!liveIds.has(actionId) && !tracked.resolved) {
          await this.markResolved(actionId, {
            actionId,
            approved: false,
            message: "已失效（在其他入口处置或超时）",
          });
          this.opts.onExpired?.(actionId);
        }
      }
    } catch {
      // server 不可达：静默，下一轮再试（channel 不影响 serve 主进程）
    } finally {
      this.#polling = false;
    }
  }

  /**
   * 处置入口：transport 卡片按钮回调调用。幂等——已处置的 actionId 直接忽略
   * （防重复点击双写）。返回处置结果与用户可见消息（宿主发回 IM）。
   */
  async resolve(
    actionId: string,
    approved: boolean,
    note?: string
  ): Promise<{ handled: boolean; message?: string }> {
    const tracked = this.#cards.get(actionId);
    if (!tracked || tracked.resolved) {
      return { handled: false, message: "该审批已被处置，无需重复操作。" };
    }
    try {
      await this.api.resolveAction(actionId, approved, note);
    } catch (err) {
      // server 拒绝（已超时/已处置）：仍置灰卡片，避免用户反复点
      const message = err instanceof Error ? `处置失败：${err.message}` : "处置失败";
      await this.markResolved(actionId, { actionId, approved: false, message });
      return { handled: false, message };
    }
    const message = approved ? `✅ 已批准（${actionId.slice(0, 8)}…），会话将继续。` : `❌ 已拒绝（${actionId.slice(0, 8)}…）。`;
    await this.markResolved(actionId, { actionId, approved, message });
    return { handled: true, message };
  }

  private async markResolved(actionId: string, r: { actionId: string; approved: boolean; message?: string }): Promise<void> {
    const tracked = this.#cards.get(actionId);
    if (!tracked) return;
    tracked.resolved = true;
    for (const messageId of tracked.messageIds.values()) {
      try {
        await this.transport.updateApprovalCardAsResolved(messageId, { ...r });
      } catch {
        // 单目标置灰失败可容忍（卡片仍可点，resolve 幂等兜底）
      }
    }
    // 终结的卡片保留在 tracked 里直到动作过期清理（内存量级：单管理员日常 <<100）
  }
}
