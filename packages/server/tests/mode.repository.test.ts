import { describe, it, expect } from "vitest";
import { MemoryStorageDriver } from "../src/storage/drivers/memory.driver.js";
import { SQLiteStorageDriver } from "../src/storage/drivers/sqlite.driver.js";
import { ModeRepository, ModeValidationError } from "../src/storage/repositories/mode.repository.js";

/** 双驱动参数化（对齐 memory.repository.test.ts 往返一致门禁） */
const drivers = [
  { name: "memory", make: () => new MemoryStorageDriver() },
  { name: "sqlite", make: () => new SQLiteStorageDriver(":memory:") },
];

describe.each(drivers)("ModeRepository [$name]", ({ make }) => {
  it("list 懒播种 global/steward 内置模式（幂等）", async () => {
    const repo = new ModeRepository(make());
    const first = await repo.list();
    expect(first.map((m) => m.id).sort()).toEqual(["global", "steward"]);
    const global = first.find((m) => m.id === "global")!;
    expect(global.builtin).toBe(true);
    expect(global.selectable).toBe(true);
    const steward = first.find((m) => m.id === "steward")!;
    expect(steward.selectable).toBe(false); // 会话不可选
    expect(steward.tools?.stewardToolset).toBe(true);
    // 二次 list 不重复播种
    expect((await repo.list()).map((m) => m.id).sort()).toEqual(["global", "steward"]);
  });

  it("create + get + update 往返；id 冲突 400 语义（ModeValidationError）", async () => {
    const repo = new ModeRepository(make());
    const created = await repo.create({
      name: "编码",
      description: "全工具 + review",
      tools: { disabled: ["context_archive"] },
      permission: "review",
      systemContext: "你是编码助手",
    });
    expect(created.id).toMatch(/^mode-/);
    expect(await repo.get(created.id)).toMatchObject({ name: "编码", permission: "review" });

    const updated = await repo.update(created.id, { permission: "auto", description: "  " });
    expect(updated?.permission).toBe("auto");
    expect(updated?.description).toBeUndefined(); // 空白串归一为 undefined

    await expect(repo.create({ id: created.id, name: "冲突" } as never)).rejects.toThrow(
      ModeValidationError
    );
  });

  it("enabled/disabled 互斥：create 与 update 都拒收双填", async () => {
    const repo = new ModeRepository(make());
    await expect(
      repo.create({ name: "x", tools: { enabled: ["fs_read"], disabled: ["bash_run"] } })
    ).rejects.toThrow(/互斥/);
    await expect(
      repo.create({ name: "x", skills: { enabled: ["a"], disabled: ["b"] } })
    ).rejects.toThrow(/互斥/);
    const created = await repo.create({ name: "y" });
    await expect(
      repo.update(created.id, { mcp: { enabled: ["m1"], disabled: ["m2"] } })
    ).rejects.toThrow(/互斥/);
    // 互斥但可各自合法单边
    await repo.update(created.id, { mcp: { enabled: ["m1"] } });
    expect((await repo.get(created.id))?.mcp).toEqual({ enabled: ["m1"] });
  });

  it("builtin 内容漂移自愈：存量旧 steward 行重启后长出 systemContext/skills（createdAt 保留）", async () => {
    const repo = new ModeRepository(make());
    // 预置旧格式 steward 行（无 systemContext/skills，模拟升级前的存量库）
    await (repo as unknown as { driver: { set: (c: string, id: string, v: unknown) => Promise<void> } }).driver.set(
      "modes", "steward",
      {
        id: "steward", name: "管家", builtin: true, selectable: false,
        tools: { stewardToolset: true },
        createdAt: 1700000000000, updatedAt: 1700000000000,
      },
    );
    await repo.list(); // 触发 ensureSeeded 自愈
    const steward = await repo.get("steward");
    expect(steward?.systemContext).toContain("vuagent 管家");
    expect(steward?.skills?.enabled).toEqual([]);
    expect(steward?.createdAt).toBe(1700000000000); // createdAt 不漂移
  });

  it("builtin 拒改拒删；非 builtin 可删", async () => {
    const repo = new ModeRepository(make());
    await expect(repo.update("global", { name: "改名" })).rejects.toThrow(/builtin/);
    await expect(repo.delete("steward")).rejects.toThrow(/builtin/);
    const created = await repo.create({ name: "临时" });
    expect(await repo.delete(created.id)).toBe(true);
    expect(await repo.get(created.id)).toBeNull();
    expect(await repo.delete("missing")).toBe(false);
  });

  it("空数组/空白串归一化：不落垃圾字段", async () => {
    const repo = new ModeRepository(make());
    const created = await repo.create({
      name: "z",
      tools: { enabled: [], disabled: ["bash_run"] },
    });
    expect(created.tools).toEqual({ disabled: ["bash_run"] }); // 空 enabled 被剔除
  });
});

describe("ensureSeeded 写放大修复（S3）+ 三清单守卫", () => {
  const make = () => new MemoryStorageDriver();
  it("S3: 内容未变时 ensureSeeded 零写入（不再每读重写）", async () => {
    const driver = make();
    const repo1 = new ModeRepository(driver);
    await repo1.list(); // 首次 seed 落库
    let sets = 0;
    const baseSet = driver.set.bind(driver);
    const counting = Object.assign(driver, {
      set: async (c: string, id: string, v: unknown) => {
        sets++;
        return baseSet(c, id, v);
      },
    });
    const repo2 = new ModeRepository(counting);
    await repo2.list(); // 内容已稳定 → 不应再写
    await repo2.get("steward");
    expect(sets).toBe(0);
  });

  it("守卫: STEWARD_TOOLSET 与 createStewardTools 注册名集相等（三清单漂移即报红）", async () => {
    const { createStewardTools } = await import("../src/tools/steward/index.js");
    const { STEWARD_TOOLSET } = await import("../src/core/mode-resolver.js");
    const tools = createStewardTools({
      workspaceRepo: { list: async () => [] } as never,
      sessionRepo: { list: async () => [], get: async () => null } as never,
      executionHub: { isRunning: () => false, getEventLog: () => undefined } as never,
      defaultPermissionMode: "review",
    });
    const registered = tools.map((t) => t.name).sort();
    expect([...STEWARD_TOOLSET].sort()).toEqual(registered);
  });

  it("守卫: seed 文案不含工具数量声明（数量随注册漂移，改为无数字文案）", async () => {
    const repo = new ModeRepository(make());
    const steward = await repo.get("steward");
    expect(steward?.systemContext).not.toMatch(/\d+\s*件/); // 不再有会过期的计数
    expect(steward?.systemContext).toContain("session_turn_detail"); // 新工具在册
  });
});
