import path from "node:path";
import {
  CheckpointRepository,
  ConfigResolver,
  HarnessConfigRepository,
  SQLiteStorageDriver,
  SessionRepository,
  SettingsRepository,
} from "@vuagent/server";
import type { MissionEnvelope } from "./envelope.js";
import type { EnvoyReport } from "./report.js";

/**
 * missions.db 数据层（envoy-design.md §5.1，分库拍板）：
 * - `missions.db` = envoy 自有 schema（mission 索引 + 复用 server 仓储类的
 *   mission 会话/轮次/checkpoint），独立 SQLite 驱动实例，同款 PRAGMA
 *   （WAL + busy_timeout=5000，多 envoy 并发写同一库仍需要）；
 * - server 主库**只读挂载**（配置中心 + 模型档案，§7/§8）——envoy 不写主库，
 *   四个查询面泄漏点随分库天然消解（§5.2）；
 * - workspace 软引用：mission 记路径 + 可选已注册 id 快照，不写 server 工作区表。
 */

export const MISSIONS_DB_FILENAME = "missions.db";
/** envoy 自有集合名（missions.db 内；与 server 集合命名空间无交集） */
export const MISSIONS_COLLECTION = "envoy_missions";

export type MissionRunStatus =
  | "running"
  | "completed"
  | "failed"
  | "budget_exhausted"
  | "approval_denied"
  | "cancelled";

export interface MissionRecordEntity {
  id: string;
  /** missions.db 内的 mission 会话行（复用 SessionRepository，P1 观测面回放入口） */
  sessionId: string;
  /** 软引用：工作区路径（恒存在） */
  workspacePath: string;
  /** 软引用：已注册 workspaceId 快照（可悬挂——server 工作区可能已删除） */
  workspaceIdSnapshot?: string;
  title?: string;
  status: MissionRunStatus;
  /** envelope 全文落库（复命与审计的事实源） */
  envelope: MissionEnvelope;
  /** 终态报告（status 离开 running 后写入） */
  report?: EnvoyReport;
  lineage?: { parentSessionId?: string; traceId?: string };
  /** 承载本 mission 的执行进程 pid（孤儿回收的存活探测依据，2026-12-24） */
  pid?: number;
  createdAt: number;
  updatedAt: number;
  startedAt?: number;
  finishedAt?: number;
}

export class MissionRepository {
  constructor(private driver: import("@vuagent/server").IStorageDriver) {}

  async create(data: {
    id: string;
    sessionId: string;
    workspacePath: string;
    workspaceIdSnapshot?: string;
    title?: string;
    envelope: MissionEnvelope;
    lineage?: MissionRecordEntity["lineage"];
    pid?: number;
  }): Promise<MissionRecordEntity> {
    const now = Date.now();
    const entity: MissionRecordEntity = {
      id: data.id,
      sessionId: data.sessionId,
      workspacePath: data.workspacePath,
      ...(data.workspaceIdSnapshot ? { workspaceIdSnapshot: data.workspaceIdSnapshot } : {}),
      ...(data.title ? { title: data.title } : {}),
      status: "running",
      envelope: data.envelope,
      ...(data.lineage ? { lineage: data.lineage } : {}),
      ...(data.pid ? { pid: data.pid } : {}),
      createdAt: now,
      updatedAt: now,
      startedAt: now,
    };
    await this.driver.set(MISSIONS_COLLECTION, entity.id, entity);
    return entity;
  }

  async get(id: string): Promise<MissionRecordEntity | null> {
    return (await this.driver.get<MissionRecordEntity>(MISSIONS_COLLECTION, id)) ?? null;
  }

  async update(
    id: string,
    patch: Partial<Omit<MissionRecordEntity, "id" | "createdAt">>
  ): Promise<MissionRecordEntity | null> {
    const existing = await this.get(id);
    if (!existing) return null;
    const updated: MissionRecordEntity = {
      ...existing,
      ...patch,
      updatedAt: Date.now(),
      ...(patch.status && patch.status !== "running" ? { finishedAt: Date.now() } : {}),
    };
    await this.driver.set(MISSIONS_COLLECTION, id, updated);
    return updated;
  }

  async list(): Promise<MissionRecordEntity[]> {
    return this.driver.list<MissionRecordEntity>(MISSIONS_COLLECTION);
  }
}

export interface EnvoyDataLayer {
  /** missions.db 驱动（envoy 读写） */
  missionsDb: SQLiteStorageDriver;
  /** server 主库驱动（只读挂载；未请求配置/档案层时 undefined） */
  mainDb?: SQLiteStorageDriver;
  missions: MissionRepository;
  sessions: SessionRepository;
  checkpoints: CheckpointRepository;
  /** 主库模型档案（§7 三级来源的 ②③ 级；未挂主库时 undefined） */
  settings?: SettingsRepository;
  /** 主库配置中心（§8 同链解析；未挂主库时 undefined） */
  config?: ConfigResolver;
  close(): void;
}

export interface CreateEnvoyDataLayerOptions {
  /** 数据目录（missions.db 解析为 `<dataDir>/missions.db`）；与 missionsDbPath 二选一 */
  dataDir?: string;
  /** 显式 missions.db 路径（测试/非标准布局） */
  missionsDbPath?: string;
  /** server 主库路径（CLI 侧由 resolveDataPaths(...).dbPath 接线）；缺省不挂配置/档案层 */
  mainDbPath?: string;
}

export function resolveMissionsDbPath(dataDir: string): string {
  return path.join(dataDir, MISSIONS_DB_FILENAME);
}

/**
 * 组装 envoy 数据层。永不静默吞错：missions.db 打不开（权限/损坏）直接抛出，
 * 执行器（TASK-155）按 exit 1 处理。
 */
export function createEnvoyDataLayer(options: CreateEnvoyDataLayerOptions): EnvoyDataLayer {
  const missionsDbPath =
    options.missionsDbPath ??
    (options.dataDir ? resolveMissionsDbPath(options.dataDir) : undefined);
  if (!missionsDbPath) {
    throw new Error("createEnvoyDataLayer: 需要 dataDir 或 missionsDbPath 之一");
  }

  const missionsDb = new SQLiteStorageDriver(missionsDbPath);
  let closed = false;
  const layer: EnvoyDataLayer = {
    missionsDb,
    missions: new MissionRepository(missionsDb),
    sessions: new SessionRepository(missionsDb),
    checkpoints: new CheckpointRepository(missionsDb),
    close() {
      // 幂等：afterEach/执行器结束/信号清理可能多次触发，双关库抛 "database is not open"
      if (closed) return;
      closed = true;
      missionsDb.close();
      layer.mainDb?.close();
    },
  };

  if (options.mainDbPath) {
    // 主库只读挂载：驱动构造即建表（幂等），WAL 下并发读者安全；
    // envoy 对主库的全部访问是 get/list——不落任何写路径（§5.1 拍板）。
    const mainDb = new SQLiteStorageDriver(options.mainDbPath);
    layer.mainDb = mainDb;
    layer.settings = new SettingsRepository(mainDb);
    layer.config = new ConfigResolver(new HarnessConfigRepository(mainDb));
  }

  return layer;
}
