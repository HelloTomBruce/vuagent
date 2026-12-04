import type { ChatMessage } from "./context-compactor.js";
import type { SessionEntity, TurnEntity } from "../storage/interfaces.js";
import type { CheckpointEntity } from "../storage/interfaces.js";

/**
 * 最近 checkpoint 快照取数（压缩端点与上下文审视端点共用，**勿各自实现**）。
 *
 * 两个端点的历史口径必须一致：压缩是对「模型将看到的历史」做折叠，审视面是把同一份
 * 历史拆成块展示。取数若分叉（一个读拆分集合、一个读内联），会出现「压缩后释放了 X，
 * 审视面却显示历史没变」——用户会认为其中一个在撒谎。
 *
 * W2 拆行形态（0.7.0+）：优先独立集合 latestWithSnapshot（快照是累积全量历史），
 * 该集合里的 turn 行已缺失时视为无历史（不跨源拼接）；
 * 纯 legacy / 迁移前数据回退旧式倒序扫描 turn 内联 checkpoints。
 */

/** 结构性依赖：只需要「拿最新带快照的 checkpoint」这一件事 */
export interface CheckpointSnapshotSource {
  latestWithSnapshot(sessionId: string): Promise<CheckpointEntity | null>;
}

export interface CheckpointSnapshotInput {
  checkpointsRepo: CheckpointSnapshotSource;
}

export interface ResolvedSnapshot {
  messages: ChatMessage[];
  turn: TurnEntity;
  checkpoint: CheckpointEntity | null;
  /** 是否来自拆分集合（压缩端点据此选择 append 通道） */
  fromSplit: boolean;
}

export async function resolveLatestSnapshot(
  checkpointsRepo: CheckpointSnapshotSource,
  session: SessionEntity
): Promise<ResolvedSnapshot | null> {
  const latestSplit = await checkpointsRepo.latestWithSnapshot(session.id);
  if (latestSplit) {
    const turn = session.turns.find((t) => t.id === latestSplit.turnId) ?? null;
    // 与压缩端点历史口径一致：拆行快照存在但轮次行已缺失 → 视为无历史（不跨源拼接）
    if (!turn) return null;
    return {
      messages: latestSplit.messagesSnapshot as ChatMessage[],
      turn,
      checkpoint: latestSplit,
      fromSplit: true,
    };
  }
  for (let i = session.turns.length - 1; i >= 0; i--) {
    const turn = session.turns[i];
    const cps = Array.isArray(turn.checkpoints) ? turn.checkpoints : [];
    for (let j = cps.length - 1; j >= 0; j--) {
      const cp = cps[j] as CheckpointEntity;
      if (cp && Array.isArray(cp.messagesSnapshot) && cp.messagesSnapshot.length > 0) {
        return { messages: cp.messagesSnapshot as ChatMessage[], turn, checkpoint: cp, fromSplit: false };
      }
    }
  }
  return null;
}
