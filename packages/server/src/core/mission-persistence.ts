/**
 * 特使持久化模块（MissionSupervisor 拆分 · 2026-12-25）：
 * missions.db（envoy 平面库）的全部读写——paused 标记、终态行回收、级联删除、
 * 行读取面。数据面纪律：不写 server 主库；missions.db 属 envoy 平面库，
 * 子进程是唯一常规写者，server 侧仅 paused 标记与人工级联删除。
 */

import path from "node:path";
import { likePrefix } from "../storage/keys.js";
import { SQLiteStorageDriver } from "../storage/drivers/sqlite.driver.js";
import { MISSIONS_COLLECTION } from "./mission-events.js";

const SESSIONS_COLLECTION = "sessions";
const TURNS_COLLECTION = "session_turns";
const CHECKPOINTS_COLLECTION = "session_checkpoints";

export class MissionStore {
  private driver?: SQLiteStorageDriver;

  constructor(private readonly dataDir: string) {}

  /** missions.db 惰性单例 */
  db(): SQLiteStorageDriver {
    if (!this.driver) {
      this.driver = new SQLiteStorageDriver(path.join(this.dataDir, "missions.db"));
    }
    return this.driver;
  }

  async getMissionRow<T>(missionId: string): Promise<T | undefined> {
    return (await this.db().get<T>(MISSIONS_COLLECTION, missionId)) ?? undefined;
  }

  /** paused 标记落 mission 记录（观测面状态标记 fail-open；子进程报告仍是事实源） */
  async markPaused(missionId: string, paused: boolean): Promise<void> {
    try {
      const driver = this.db();
      const row = await driver.get<{ status?: string } & Record<string, unknown>>(
        MISSIONS_COLLECTION,
        missionId
      );
      if (!row) return;
      await driver.set(MISSIONS_COLLECTION, missionId, {
        ...row,
        status: paused ? "paused" : "running",
      });
    } catch {
      // fail-open
    }
  }

  /**
   * 级联删除：missions.db 内 mission 记录 + sessions + session_turns /
   * session_checkpoints（会话前缀）全链删除。调用方（facade）先做终态校验。
   */
  async cascadeDelete(missionId: string, sessionId?: string): Promise<void> {
    const driver = this.db();
    await driver.delete(MISSIONS_COLLECTION, missionId);
    if (!sessionId) return;
    await driver.delete(SESSIONS_COLLECTION, sessionId);
    // session_turns / session_checkpoints：生产行是 wrapper { index, turn }——
    // 行内无顶层 id 可判，级联删除改走 kv_store 键前缀直删（keys.ts likePrefix
    // 与仓储同源：先转义元字符再追加通配符）
    const database = (
      driver as unknown as {
        database?: {
          prepare: (sql: string) => { run: (...params: unknown[]) => void };
        };
      }
    ).database;
    if (database) {
      const prefix = likePrefix(`${sessionId}:`);
      database
        .prepare("DELETE FROM kv_store WHERE collection = ? AND id LIKE ? ESCAPE '\\'")
        .run(TURNS_COLLECTION, prefix);
      database
        .prepare("DELETE FROM kv_store WHERE collection = ? AND id LIKE ? ESCAPE '\\'")
        .run(CHECKPOINTS_COLLECTION, prefix);
    } else {
      // 非 SQLite 形态（理论不达）：退化为全表扫描 + 行内判断（wrapper/顶层双兼容）
      const turns = await driver.list<{ id?: string; turn?: { id?: string } }>(TURNS_COLLECTION);
      for (const row of turns) {
        const rowId = typeof row.id === "string" ? row.id : row.turn?.id;
        if (typeof rowId === "string" && rowId.startsWith(`${sessionId}:`)) {
          await driver.delete(TURNS_COLLECTION, rowId);
        }
      }
      const checkpoints = await driver.list<{ id?: string; turn?: { id?: string } }>(
        CHECKPOINTS_COLLECTION
      );
      for (const row of checkpoints) {
        const rowId = typeof row.id === "string" ? row.id : row.turn?.id;
        if (typeof rowId === "string" && rowId.startsWith(`${sessionId}:`)) {
          await driver.delete(CHECKPOINTS_COLLECTION, rowId);
        }
      }
    }
  }
}
