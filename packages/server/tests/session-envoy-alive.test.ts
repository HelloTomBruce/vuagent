import { mkdtemp, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createHarnessServer, SQLiteStorageDriver, type MissionSupervisor } from "../src/index.js";

/**
 * 断裂4（TASK-167）：isRunning 与 envoyAlive 分维度——
 * /api/sessions 与 /api/sessions/:id 两个真值并列（主轮次在途 vs 特使存活），
 * 不再合并进同一布尔（此前 isRunning ∪ hasRunningMissions 让「特使在跑」
 * 伪装成「主 agent 在跑」，侧栏脉冲点失真）。
 *
 * supervisor 以最小桩注入：只实现 server 启动/列表路径触达的方法，
 * hasRunningMissionsForSession 由可变集合驱动（特使存活态可翻转）。
 */
function stubSupervisor(alive: Set<string>): MissionSupervisor {
  return {
    hasRunningMissionsForSession: (sessionId: string) => alive.has(sessionId),
    hasEvents: () => false,
    drainEvents: () => [],
    incrementAutoTurn: () => 1,
    resetAutoTurnCounter: () => {},
    recoverStaleRows: async () => {},
    setMaxConcurrent: () => {},
    shutdown: () => {},
    subscribeMissionEvents: () => () => {},
    getMissionDb: () => null,
    get: () => undefined,
    cancel: async () => false,
    delete: async () => false,
    pause: async () => false,
    resume: async () => false,
  } as unknown as MissionSupervisor;
}

describe("断裂4：isRunning 与 envoyAlive 分维度（/api/sessions）", () => {
  it("列表：envoyAlive=true 时 isRunning 保持 false（合并删除的直接证据）", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "envoy-alive-"));
    const workspace = path.join(root, "repo");
    await mkdir(workspace, { recursive: true });
    const dbPath = path.join(root, "harness.db");

    const alive = new Set<string>();
    const harness = createHarnessServer({
      dbPath,
      storageDriver: new SQLiteStorageDriver(dbPath),
      missionSupervisor: stubSupervisor(alive),
    });

    const ws = await harness.workspaceRepo.create({
      name: "alive-split",
      rootPath: workspace,
      permission: "read-write",
    });
    const session = await harness.sessionRepo.create({
      workspaceId: ws.id,
      title: "s",
    });

    // 基线：两维均 false
    const listRes = await harness.app.request("/api/sessions");
    const list = (await listRes.json()) as Array<{ id: string; isRunning?: boolean; envoyAlive?: boolean }>;
    const before = list.find((s) => s.id === session.id);
    expect(before?.isRunning).toBe(false);
    expect(before?.envoyAlive).toBe(false);

    // 特使存活：envoyAlive 翻 true，isRunning 不受牵连（断裂4 核心断言）
    alive.add(session.id);
    const listRes2 = await harness.app.request("/api/sessions");
    const list2 = (await listRes2.json()) as Array<{ id: string; isRunning?: boolean; envoyAlive?: boolean }>;
    const during = list2.find((s) => s.id === session.id);
    expect(during?.envoyAlive).toBe(true);
    expect(during?.isRunning).toBe(false);

    await harness.close();
    await rm(root, { recursive: true, force: true });
  });

  it("详情：/api/sessions/:id 同口径并列 envoyAlive", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "envoy-alive-detail-"));
    const workspace = path.join(root, "repo");
    await mkdir(workspace, { recursive: true });
    const dbPath = path.join(root, "harness.db");

    const alive = new Set<string>();
    const harness = createHarnessServer({
      dbPath,
      storageDriver: new SQLiteStorageDriver(dbPath),
      missionSupervisor: stubSupervisor(alive),
    });

    const ws = await harness.workspaceRepo.create({
      name: "alive-detail",
      rootPath: workspace,
      permission: "read-write",
    });
    const session = await harness.sessionRepo.create({
      workspaceId: ws.id,
      title: "s",
    });
    alive.add(session.id);

    const detail = (await (
      await harness.app.request(`/api/sessions/${session.id}`)
    ).json()) as { isRunning?: boolean; envoyAlive?: boolean };
    expect(detail.envoyAlive).toBe(true);
    expect(detail.isRunning).toBe(false);

    await harness.close();
    await rm(root, { recursive: true, force: true });
  });
});
