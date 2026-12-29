import { redactSecrets } from "./memory-secret-scan.js";
import type { MemoryRepository } from "../storage/repositories/memory.repository.js";

/**
 * 会话级记忆摘要快照（TASK-179，设计 workspace-memory-design.md §6）。
 *
 * KV-cache 硬约束：系统提示是请求前缀，若 memory-digest 块逐轮变化（lastUsedAt 刷新
 * 导致排序漂移、会话中 save/forget 增删条目），整条请求前缀缓存全碎（Manus 10× 价差）。
 * 因此 digest 按会话快照：首轮计算（touch=true，注入即消费），本会话后续轮逐字节复用；
 * 会话中的写入不回填快照——模型对自己当会保存的内容本就有数，下个会话自然纳入。
 * 快照上限 LRU 驱逐防泄漏；inspector 展示路径 peek 复用同一快照（miss 才自算 touch:false）。
 */
export interface MemoryDigestSnapshot {
  text: string;
  matched: string[];
}

export interface SessionMemoryDigestConfig {
  /** config memory.digestMaxChars */
  maxChars: number;
  /** config memory.ttlDays；0 = 永不过期 */
  ttlDays: number;
}

export class SessionMemoryDigestStore {
  private cache = new Map<string, MemoryDigestSnapshot>();

  constructor(private readonly maxSessions = 200) {}

  /**
   * agent-loop 注入路径：会话首计算并快照（activeDigest 内部 touch 命中条目），
   * 本会话后续轮复用同一文本（逐字节稳定，守前缀缓存）。
   * 命中即重排（delete+set）——真 LRU：活跃会话永不驱逐。
   */
  async resolve(
    memoryRepo: MemoryRepository,
    sessionId: string,
    workspaceRoot: string,
    cfg: SessionMemoryDigestConfig
  ): Promise<MemoryDigestSnapshot> {
    const hit = this.cache.get(sessionId);
    if (hit) {
      this.cache.delete(sessionId);
      this.cache.set(sessionId, hit);
      return hit;
    }
    const digest = await memoryRepo.activeDigest(workspaceRoot, {
      maxChars: cfg.maxChars,
      ttlDays: cfg.ttlDays,
    });
    const snapshot: MemoryDigestSnapshot = { ...digest, text: redactSecrets(digest.text) };
    this.cache.set(sessionId, snapshot);
    this.evict();
    return snapshot;
  }

  /** inspector 展示路径：同源复用（与模型实跑一致）；miss 返回 undefined 由调用方自算（touch:false） */
  peek(sessionId: string): MemoryDigestSnapshot | undefined {
    return this.cache.get(sessionId);
  }

  /** 面板整体重置 / 测试清理 */
  invalidate(sessionId?: string): void {
    if (sessionId === undefined) this.cache.clear();
    else this.cache.delete(sessionId);
  }

  private evict(): void {
    while (this.cache.size > this.maxSessions) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
  }
}
