import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CONFIG_SCHEMA,
  ConfigResolver,
  HarnessConfigRepository,
  MissionSupervisor,
  MissionSupervisorError,
  SQLiteStorageDriver,
  createHarnessServer,
} from "../src/index.js";

/** TASK-160：envoy 设置命名空间 + supervisor 并发上限接线 */

const H = { "Content-Type": "application/json", Origin: "http://localhost:5173" };

describe("envoy 命名空间（config-schema 表驱动）", () => {
  it("schema 定义：默认 4 / 范围 0~32", () => {
    const ns = CONFIG_SCHEMA.find((n) => n.id === "envoy");
    expect(ns).toBeDefined();
    const field = ns!.fields.find((f) => f.key === "maxConcurrentMissions");
    expect(field?.default).toBe(4);
    expect(field?.min).toBe(0);
    expect(field?.max).toBe(32);
  });

  it("resolver 默认值：空库 → maxConcurrentMissions=4", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "envoy-cfg-"));
    try {
      const db = new SQLiteStorageDriver(path.join(dir, "harness.db"));
      const resolver = new ConfigResolver(new HarnessConfigRepository(db));
      const values = await resolver.resolve("envoy");
      expect(values?.maxConcurrentMissions).toBe(4);
      await db.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("setMaxConcurrent 运行期覆盖", () => {
  it("覆盖优先于构造参；0 = 不限", () => {
    const dir = {} as string;
    void dir;
    const sup = new MissionSupervisor({
      dataDir: path.join(tmpdir(), "envoy-sup-cap"),
      envoyEntry: "/fake/e.js",
      spawnFn: () => ({
        writeStdin() {},
        kill() {},
        onStdoutLine() {},
        onStderrLine() {},
        onExit() {},
      }),
    });
    sup.dispatch("{}");
    sup.setMaxConcurrent(1);
    expect(() => sup.dispatch("{}")).toThrowError(MissionSupervisorError);
    sup.setMaxConcurrent(0);
    expect(sup.dispatch("{}")).toBeTruthy();
    sup.shutdown();
  });
});

describe("harness 接线：boot 读存储覆盖 + PATCH 即时生效", () => {
  let dir: string;
  let dbPath: string;
  let harness: ReturnType<typeof createHarnessServer>;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "envoy-wire-"));
    dbPath = path.join(dir, "harness.db");
    // 存储覆盖先行（boot 异步读取）
    const db = new SQLiteStorageDriver(dbPath);
    await db.set("harness_config", "envoy", {
      namespace: "envoy",
      values: { maxConcurrentMissions: 1 },
      scope: "global",
      updatedAt: Date.now(),
    });
    await db.close();
    harness = createHarnessServer({
      dbPath,
      storageDriver: new SQLiteStorageDriver(dbPath),
    });
  });

  afterEach(async () => {
    await harness.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("boot 应用存储覆盖：上限 1 → 第二次派发 CAP_REACHED", async () => {
    await new Promise((r) => setTimeout(r, 30)); // boot 异步接线
    const sup = harness.missionSupervisor;
    expect(sup.dispatch("{}")).toBeTruthy();
    expect(() => sup.dispatch("{}")).toThrowError(MissionSupervisorError);
  });

  it("PATCH /api/config/envoy 即时生效：上限热更新", async () => {
    await new Promise((r) => setTimeout(r, 30));
    const patch = await harness.app.fetch(new Request("http://localhost/api/config/envoy", {
      method: "PATCH",
      headers: H,
      body: JSON.stringify({ maxConcurrentMissions: 2 }),
    }));
    expect(patch.status).toBe(200);
    const sup = harness.missionSupervisor;
    sup.dispatch("{}");
    sup.dispatch("{}");
    expect(() => sup.dispatch("{}")).toThrowError(MissionSupervisorError);
  });
});
