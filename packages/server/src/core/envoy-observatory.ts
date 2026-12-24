import type { IStorageDriver } from "../storage/drivers/base.driver.js";
import { SessionRepository } from "../storage/repositories/session.repository.js";
import { MISSIONS_COLLECTION } from "./mission-supervisor.js";

/**
 * Envoy 观测层数据访问（envoy-orchestration-p1-design.md §3）：
 * 跨库只读 missions.db——mission 行 + 会话轮次摘要 + 完整会话装配（回放）。
 * duck-type 行结构（missions.db 由 envoy 进程落库，字段缺失容忍）。
 */

export interface EnvoyMissionRowLike {
  id: string;
  sessionId?: string;
  title?: string;
  status?: string;
  workspacePath?: string;
  lineage?: { parentSessionId?: string; traceId?: string };
  report?: {
    status?: string;
    finishReason?: string;
    summary?: string;
    /** 结论契约：产物清单（finish_task deliverables 编译，path 为工作区内相对/绝对路径） */
    artifacts?: Array<{ path: string; kind?: string }>;
    metrics?: Record<string, unknown>;
    error?: { code?: string; message?: string };
  };
  createdAt?: number;
  startedAt?: number;
  finishedAt?: number;
  [key: string]: unknown;
}

export async function listEnvoyMissions(
  driver: { list: <T>(collection: string) => Promise<T[]> }
): Promise<EnvoyMissionRowLike[]> {
  return driver.list<EnvoyMissionRowLike>(MISSIONS_COLLECTION);
}

export interface EnvoyTurnSummary {
  id: string;
  prompt: string;
  status?: string;
  finishReason?: string;
  stepCount?: number;
  abortedReason?: string;
}

export interface EnvoyMissionDetail {
  mission: EnvoyMissionRowLike;
  /** 子会话轮次摘要（完整回放走 /replay） */
  turns: EnvoyTurnSummary[];
}

/** 详情：mission 行 + 子会话轮次摘要（session_turns 前缀行） */
export async function getEnvoyMissionDetail(
  driver: IStorageDriver,
  missionId: string
): Promise<EnvoyMissionDetail | null> {
  const mission = await driver.get<EnvoyMissionRowLike>(MISSIONS_COLLECTION, missionId);
  if (!mission) return null;
  const sessionId = mission.sessionId;
  const turns: EnvoyTurnSummary[] = [];
  if (sessionId) {
    // 生产行形态为 wrapper { index, turn: TurnEntity }，键 = `${sessionId}:${turnId}`。
    // 行内无顶层会话前缀 id——会话过滤交给存储层 listByPrefix（SQLite 驱动已有能力，
    // 与 SessionRepository 同源）；legacy 顶层 id 行经键前缀同样命中，双形态兼容。
    const prefixSupport = driver as IStorageDriver & {
      listByPrefix?: (
        collection: string,
        prefix: string
      ) => Promise<Array<{ id?: string; index?: number; turn?: Record<string, unknown> }>>;
    };
    const rows: Array<{ id?: string; index?: number; turn?: Record<string, unknown> }> =
      typeof prefixSupport.listByPrefix === "function"
        ? // 裸前缀：driver 内部自转义+加通配（传已转义前缀会双重转义导致零命中）
          await prefixSupport.listByPrefix("session_turns", `${sessionId}:`)
        : await driver.list("session_turns");
    const collected: Array<{ order: number; summary: EnvoyTurnSummary }> = [];
    for (const row of rows) {
      const turn = (row.turn ?? row) as Record<string, unknown>;
      const rowId =
        typeof row.id === "string" && row.id
          ? row.id
          : typeof turn.id === "string"
            ? `${sessionId}:${turn.id}`
            : undefined;
      if (!rowId || !rowId.startsWith(`${sessionId}:`)) continue;
      collected.push({
        order: typeof row.index === "number" ? row.index : Number.MAX_SAFE_INTEGER,
        summary: {
          id: rowId,
          prompt: String(turn.prompt ?? "").slice(0, 200),
          status: typeof turn.status === "string" ? turn.status : undefined,
          finishReason: typeof turn.finishReason === "string" ? turn.finishReason : undefined,
          stepCount: typeof turn.stepCount === "number" ? turn.stepCount : undefined,
          abortedReason: typeof turn.abortedReason === "string" ? turn.abortedReason : undefined,
        },
      });
    }
    collected.sort((a, b) => a.order - b.order || a.summary.id.localeCompare(b.summary.id));
    turns.push(...collected.map((c) => c.summary));
  }
  return { mission, turns };
}

/** 完整回放：与 GET /api/sessions/:id 同形状的会话装配，数据源换 missions.db */
export async function getEnvoySessionReplay(
  driver: IStorageDriver,
  sessionId: string
): Promise<(Record<string, unknown> & { id: string }) | null> {
  const session = await new SessionRepository(driver).get(sessionId);
  return (session as unknown as Record<string, unknown> & { id: string }) ?? null;
}
