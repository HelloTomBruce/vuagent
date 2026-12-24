import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createHarnessServer,
  MissionSupervisor,
  SQLiteStorageDriver,
  MISSIONS_COLLECTION,
} from "../src/index.js";

/** TASK-158：missions 观测/操作 API 路由级验收（临时 missions.db 造数据 + supervisor 注入） */

let dir: string;
let dbPath: string;
let supervisor: MissionSupervisor;
let missionsDb: SQLiteStorageDriver;
let harness: ReturnType<typeof createHarnessServer>;
let cleanupDb: SQLiteStorageDriver | undefined;

const call = async (p: string, init?: RequestInit) =>
  harness.app.fetch(new Request(`http://localhost${p}`, init));

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "envoy-api-"));
  dbPath = path.join(dir, "harness.db");
  supervisor = new MissionSupervisor({ dataDir: dir });
  harness = createHarnessServer({
    dbPath,
    storageDriver: new SQLiteStorageDriver(dbPath),
    missionSupervisor: supervisor,
  });
  missionsDb = new SQLiteStorageDriver(path.join(dir, "missions.db"));
  await missionsDb.set(MISSIONS_COLLECTION, "m1", {
    id: "m1",
    sessionId: "s1",
    title: "fix-login-retry",
    status: "completed",
    workspacePath: path.join(dir, "repo"),
    lineage: { parentSessionId: "parent-1" },
    report: { status: "completed", summary: "完成", metrics: { steps: 2 } },
    createdAt: Date.now(),
    finishedAt: Date.now(),
  });
  await missionsDb.set(MISSIONS_COLLECTION, "m2", {
    id: "m2",
    sessionId: "s2",
    title: "running-one",
    status: "running",
    lineage: { parentSessionId: "parent-2" },
    createdAt: Date.now(),
  });
  await missionsDb.set("sessions", "s1", {
    id: "s1",
    workspaceId: "w1",
    title: "envoy mission",
    status: "finished",
    turns: [
      {
        id: "t1",
        prompt: "统计文件",
        status: "done",
        finishReason: "explicit",
        stepCount: 2,
        content: "共 761 个",
      },
    ],
  });
  // 生产真实形态：wrapper { index, turn }（session.repository TurnRow）
  await missionsDb.set("session_turns", "s1:t1", {
    index: 0,
    turn: {
      id: "t1",
      sessionId: "s1",
      prompt: "统计文件",
      status: "done",
      finishReason: "explicit",
      stepCount: 2,
      content: "共 761 个",
    },
  });
  // legacy 顶层 id 行：详情兼容读（不崩、不误入他会话）——防御回归
  await missionsDb.set("session_turns", "s1:t0-legacy", {
    id: "s1:t0-legacy",
    prompt: "legacy 顶层行",
    status: "done",
  });
});

afterEach(async () => {
  await harness.close();
  missionsDb.close();
  cleanupDb?.close();
  cleanupDb = undefined;
  await rm(dir, { recursive: true, force: true });
});

describe("GET /api/envoy/missions（列表）", () => {
  it("parentSessionId 过滤 + counts 统计（m1 终态命中，m2 不属于该父会话）", async () => {
    const res = await call("/api/envoy/missions?parentSessionId=parent-1");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      missions: Array<{ id: string; status: string }>;
      counts: Record<string, number>;
    };
    expect(body.missions.map((m) => m.id)).toEqual(["m1"]);
    expect(body.counts.terminal).toBe(1);
    expect(body.counts.running).toBe(0);
  });

  it("不过滤时全量返回 + running 计数", async () => {
    const res = await call("/api/envoy/missions");
    const body = (await res.json()) as { missions: unknown[]; counts: Record<string, number> };
    expect(body.missions).toHaveLength(2);
    expect(body.counts.running).toBe(1);
  });
});

describe("GET /api/envoy/missions/:id（详情）", () => {
  it("mission + 轮次摘要（session_turns 前缀行）", async () => {
    const res = await call("/api/envoy/missions/m1");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      mission: { id: string; status: string; pendingAnswer: boolean };
      turns: Array<{ id: string; finishReason?: string; stepCount?: number }>;
    };
    expect(body.mission.id).toBe("m1");
    expect(body.mission.status).toBe("completed");
    expect(body.mission.pendingAnswer).toBe(false);
    expect(body.turns).toHaveLength(2); // wrapper 行 + legacy 顶层行双兼容
    expect(body.turns[0]).toMatchObject({ id: "s1:t1", finishReason: "explicit", stepCount: 2 });
  });

  it("未知 mission → 404 MISSION_NOT_FOUND", async () => {
    const res = await call("/api/envoy/missions/none");
    expect(res.status).toBe(404);
    expect(((await res.json()) as { code: string }).code).toBe("MISSION_NOT_FOUND");
  });
});

describe("GET /api/envoy/missions/:id/replay（完整回放）", () => {
  it("与 /api/sessions/:id 同形状的会话装配（inline turns 数据源 missions.db）", async () => {
    const res = await call("/api/envoy/missions/m1/replay");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      id: string;
      turns: Array<{ id: string; content?: string }>;
      isRunning: boolean;
    };
    expect(body.id).toBe("s1");
    expect(body.turns[0]).toMatchObject({ id: "t1", content: "共 761 个" });
    expect(body.isRunning).toBe(false);
  });

  it("无会话的 mission → 404", async () => {
    const res = await call("/api/envoy/missions/m2/replay");
    expect(res.status).toBe(404);
  });
});

describe("操作面（pause/cancel/delete）", () => {
  it("跨进程 running 行删除 → 409 INVALID_STATE（库行状态是事实源）", async () => {
    const res = await call("/api/envoy/missions/m2", { method: "DELETE" });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { code: string }).code).toBe("INVALID_STATE");
    // 行未被删
    expect(await missionsDb.get(MISSIONS_COLLECTION, "m2")).not.toBeNull();
  });

  it("终态行删除 → 200 + 级联清理（mission/会话/轮次全链）", async () => {
    const res = await call("/api/envoy/missions/m1", { method: "DELETE" });
    expect(res.status).toBe(200);
    expect(await missionsDb.get(MISSIONS_COLLECTION, "m1")).toBeNull();
    expect(await missionsDb.get("sessions", "s1")).toBeNull();
    expect(await missionsDb.get("session_turns", "s1:t1")).toBeNull();
    const detail = await call("/api/envoy/missions/m1");
    expect(detail.status).toBe(404);
    const replay = await call("/api/envoy/missions/m1/replay");
    expect(replay.status).toBe(404);
  });

  it("pause 未知 mission → 404", async () => {
    const res = await call("/api/envoy/missions/none/pause", { method: "POST" });
    expect(res.status).toBe(404);
  });
});

void cleanupDb;
