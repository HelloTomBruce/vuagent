/**
 * 特使信箱模块（MissionSupervisor 拆分 · 2026-12-25）：
 * 事件信箱（check_missions pull 面）+ session 级事件队列（auto-turn 数据源）
 * + 防循环计数器——纯投递/水位/计数状态，不含 mission 生命周期。
 * 业务映射（escalation → pendingAnswers 等）留在 facade 的 check()（需读 mission 状态）。
 */

import { ENVOY_DEBUG } from "./mission-events.js";

export interface MissionMailEntry {
  seq: number;
  missionId: string;
  parentSessionId?: string;
  kind: "escalation" | "settled" | "paused";
  payload: Record<string, unknown>;
  at: number;
}

export class MissionMailHub {
  /** 内存信箱（check_missions 消费；有界，保留最近 500 条） */
  private mail: MissionMailEntry[] = [];
  private mailSeq = 0;
  /** 各父会话的已消费水位（信箱语义：check 即读走，保持父上下文精瘦） */
  private readonly mailWatermarks = new Map<string, number>();
  /** session 级事件队列（空闲自动触发的数据源，2026-12-24） */
  private readonly eventQueues = new Map<string, Array<Record<string, unknown>>>();
  /** 连续 auto-turn 计数器（防无限循环） */
  private readonly autoTurnCounters = new Map<string, number>();

  constructor(private readonly onEvent?: (sessionId: string) => void) {}

  /**
   * 投递一条事件：入 session 队列（auto-turn 数据源）+ 内存信箱（check 面），
   * 随后触发 onEvent（事件驱动非轮询——宿主据此启动空闲 auto-turn）。
   */
  append(
    mission: { missionId: string; parentSessionId?: string },
    kind: MissionMailEntry["kind"],
    payload: Record<string, unknown>
  ): void {
    const parentSessionId = mission.parentSessionId;
    if (ENVOY_DEBUG) {
      console.error(`[envoy:event] appendMail kind=${kind} missionId=${mission.missionId} parentSessionId=${parentSessionId ?? "undefined"} payload=${JSON.stringify(payload).slice(0, 120)}`);
    }
    if (parentSessionId) {
      const queue = this.eventQueues.get(parentSessionId) ?? [];
      queue.push({
        seq: this.mailSeq + 1, // 与信箱共用 seq
        missionId: mission.missionId,
        kind,
        payload,
        at: Date.now(),
      });
      this.eventQueues.set(parentSessionId, queue);
    }
    this.mail.push({
      seq: (this.mailSeq += 1),
      missionId: mission.missionId,
      parentSessionId: mission.parentSessionId,
      kind,
      payload,
      at: Date.now(),
    });
    // 内存信箱有界：保留最近 500 条（正常情况下消费水位推进，不会堆积）
    if (this.mail.length > 500) this.mail.splice(0, this.mail.length - 500);
    // 事件到达回调（事件驱动，非轮询——宿主据此启动空闲 auto-turn）
    if (parentSessionId) {
      if (ENVOY_DEBUG) {
        console.error(`[envoy:event] firing onEvent for session=${parentSessionId} hasCallback=${typeof this.onEvent === "function"}`);
      }
      try {
        this.onEvent?.(parentSessionId);
      } catch (err) {
        if (ENVOY_DEBUG) {
          console.error(`[envoy:event] onEvent callback error: ${err instanceof Error ? err.message : err}`);
        }
      }
    }
  }

  /**
   * 读走指定父会话自上次水位以来的原始信箱行，并推进该会话消费水位
   * （信箱语义「check 即读走」，保持父上下文精瘦）。
   */
  freshSince(parentSessionId?: string): MissionMailEntry[] {
    const watermark = this.mailWatermarks.get(parentSessionId ?? "") ?? 0;
    const fresh = this.mail.filter(
      (m) => m.seq > watermark && (m.parentSessionId ?? "") === (parentSessionId ?? "")
    );
    const lastSeq = fresh.length > 0 ? fresh[fresh.length - 1].seq : watermark;
    this.mailWatermarks.set(parentSessionId ?? "", lastSeq);
    return fresh;
  }

  /** session 是否有待处理特使事件 */
  hasEvents(sessionId: string): boolean {
    return (this.eventQueues.get(sessionId)?.length ?? 0) > 0;
  }

  /** 获取所有有待处理事件的 session id 列表（空闲自动触发扫描用） */
  eventQueueSessions(): string[] {
    return [...this.eventQueues.keys()].filter((k) => (this.eventQueues.get(k)?.length ?? 0) > 0);
  }

  /** 取走指定 session 的全部事件（drain 清空，防重复触发） */
  drainEvents(sessionId: string): Array<Record<string, unknown>> {
    const events = this.eventQueues.get(sessionId) ?? [];
    this.eventQueues.delete(sessionId);
    return events;
  }

  /** 连续 auto-turn 计数 +1；返回当前计数 */
  incrementAutoTurn(sessionId: string): number {
    const n = (this.autoTurnCounters.get(sessionId) ?? 0) + 1;
    this.autoTurnCounters.set(sessionId, n);
    return n;
  }

  /** 用户主动发消息 → 重置计数（新意图优先于事件处理） */
  resetAutoTurnCounter(sessionId: string): void {
    this.autoTurnCounters.delete(sessionId);
  }
}
