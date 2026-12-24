import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createEnvoyDataLayer,
  resolveMissionsDbPath,
  MISSIONS_DB_FILENAME,
  type EnvoyDataLayer,
} from "../src/index.js";
import { validEnvelope } from "./envelope.test.js";
import { validReport } from "./report.test.js";

let dir: string;
let layer: EnvoyDataLayer;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "envoy-missions-"));
  layer = createEnvoyDataLayer({ dataDir: dir });
});

afterEach(async () => {
  layer.close();
  await rm(dir, { recursive: true, force: true });
});

describe("missions.db 数据层（envoy-design.md §5.1）", () => {
  it("missions.db 是数据目录下的 well-known 文件，且 WAL 生效（多 envoy 并发前提）", () => {
    const mode = layer.missionsDb.database.prepare("PRAGMA journal_mode").get() as {
      journal_mode: string;
    };
    expect(mode.journal_mode).toBe("wal");
    expect(resolveMissionsDbPath(dir)).toBe(path.join(dir, MISSIONS_DB_FILENAME));
  });

  it("mission 全生命周期：创建（running）→ 终态落 report → finishedAt", async () => {
    const session = await layer.sessions.create({
      workspaceId: "/tmp/repo",
      title: "fix-login-retry",
    });
    const mission = await layer.missions.create({
      id: "m-1",
      sessionId: session.id,
      workspacePath: "/tmp/repo",
      envelope: validEnvelope() as never,
    });
    expect(mission.status).toBe("running");
    expect(mission.startedAt).toBeDefined();

    const report = validReport({ status: "completed", sessionId: session.id });
    const done = await layer.missions.update("m-1", { status: "completed", report });
    expect(done?.status).toBe("completed");
    expect(done?.report?.status).toBe("completed");
    expect(done?.finishedAt).toBeDefined();
  });

  it("workspace 软引用：session.workspaceId 直接记路径，不依赖 server 工作区表", async () => {
    const session = await layer.sessions.create({ workspaceId: "/tmp/repo" });
    expect(session.workspaceId).toBe("/tmp/repo");
    const fetched = await layer.sessions.get(session.id);
    expect(fetched?.workspaceId).toBe("/tmp/repo");
  });

  it("重开数据层：mission与会话持久可读（落库不是内存态）", async () => {
    const session = await layer.sessions.create({ workspaceId: "/tmp/repo" });
    await layer.missions.create({
      id: "m-2",
      sessionId: session.id,
      workspacePath: "/tmp/repo",
      envelope: validEnvelope() as never,
    });
    layer.close();

    const reopened = createEnvoyDataLayer({ dataDir: dir });
    try {
      const mission = await reopened.missions.get("m-2");
      expect(mission?.sessionId).toBe(session.id);
      expect((await reopened.sessions.get(session.id))?.id).toBe(session.id);
    } finally {
      reopened.close();
    }
  });

  it("双实例并发写（WAL + busy_timeout）：两层数据层同库互不阻塞", async () => {
    const second = createEnvoyDataLayer({ dataDir: dir });
    try {
      const [s1, s2] = await Promise.all([
        layer.sessions.create({ workspaceId: "/tmp/a" }),
        second.sessions.create({ workspaceId: "/tmp/b" }),
      ]);
      expect(s1.id).not.toBe(s2.id);
      expect((await layer.sessions.get(s2.id))?.workspaceId).toBe("/tmp/b");
    } finally {
      second.close();
    }
  });

  it("缺 dataDir 与 missionsDbPath → 明确报错（不静默猜路径）", () => {
    expect(() => createEnvoyDataLayer({})).toThrow(/dataDir 或 missionsDbPath/);
  });

  it("mainDbPath 挂载配置/档案层；缺省不挂（config/settings undefined）", async () => {
    expect(layer.config).toBeUndefined();
    expect(layer.settings).toBeUndefined();

    const mainDbPath = path.join(dir, "harness.db");
    const withMain = createEnvoyDataLayer({ dataDir: dir, mainDbPath });
    try {
      expect(withMain.config).toBeDefined();
      expect(withMain.settings).toBeDefined();
      const execution = await withMain.config!.resolve("execution");
      expect(execution).toBeDefined();
    } finally {
      withMain.close();
    }
  });
});
