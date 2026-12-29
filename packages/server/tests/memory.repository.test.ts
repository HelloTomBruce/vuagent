import { describe, it, expect } from "vitest";
import { MemoryStorageDriver } from "../src/storage/drivers/memory.driver.js";
import { SQLiteStorageDriver } from "../src/storage/drivers/sqlite.driver.js";
import type { IStorageDriver } from "../src/storage/drivers/base.driver.js";
import {
  MemoryRepository,
  MEMORY_CONFIDENCE_MANUAL,
  type MemoryItemEntity,
} from "../src/storage/repositories/memory.repository.js";

const ROOT_A = "/var/app/project";
const ROOT_B = "/var/app/other";
const DAY = 86_400_000;

/** 双驱动参数化：同一组断言在 memory 与 sqlite 上都成立（TASK-178 往返一致门禁） */
const drivers = [
  { name: "memory", make: () => new MemoryStorageDriver() },
  { name: "sqlite", make: () => new SQLiteStorageDriver(":memory:") },
];

/** 绕过 save 的查重/时间语义，直接铺测试数据（时间戳确定性） */
async function seed(
  driver: IStorageDriver,
  partial: Partial<MemoryItemEntity> & { title: string }
): Promise<MemoryItemEntity> {
  const now = partial.createdAt ?? 1_700_000_000_000;
  const entity: MemoryItemEntity = {
    id: partial.id ?? crypto.randomUUID(),
    workspaceRoot: partial.workspaceRoot ?? ROOT_A,
    title: partial.title,
    ...(partial.detail !== undefined ? { detail: partial.detail } : {}),
    category: partial.category ?? "环境",
    status: partial.status ?? "active",
    confidence: partial.confidence ?? MEMORY_CONFIDENCE_MANUAL,
    ...(partial.sourceSessionId ? { sourceSessionId: partial.sourceSessionId } : {}),
    createdAt: now,
    updatedAt: partial.updatedAt ?? now,
    ...(partial.lastUsedAt !== undefined ? { lastUsedAt: partial.lastUsedAt } : {}),
    ...(partial.supersededById ? { supersededById: partial.supersededById } : {}),
  };
  await driver.set("memory_items", entity.id, entity);
  return entity;
}

describe("MemoryRepository（TASK-178 工作区记忆存储层）", () => {
  it.each(drivers)("$name：save→get→list 往返一致，字段完整", async ({ make }) => {
    const repo = new MemoryRepository(make());
    const saved = await repo.save({
      workspaceRoot: ROOT_A,
      title: "本机 rg 不可用需用 grep 兜底",
      detail: "macOS 宿主未装 ripgrep",
      category: "环境",
      sourceSessionId: "sess-1",
    });

    expect(saved.id).toBeDefined();
    expect(saved.status).toBe("active");
    expect(saved.confidence).toBe(MEMORY_CONFIDENCE_MANUAL);
    expect(saved.workspaceRoot).toBe(ROOT_A);
    expect(saved.sourceSessionId).toBe("sess-1");
    expect(saved.detail).toBe("macOS 宿主未装 ripgrep");

    const got = await repo.get(saved.id);
    expect(got).toEqual(saved);

    const list = await repo.listByWorkspace(ROOT_A);
    expect(list).toHaveLength(1);
    expect(list[0].title).toBe("本机 rg 不可用需用 grep 兜底");
    // 其他工作区不可见
    expect(await repo.listByWorkspace(ROOT_B)).toHaveLength(0);
  });

  it.each(drivers)("$name：查重拒绝同义标题（精确/去空白/大小写），跨工作区不受影响", async ({ make }) => {
    const repo = new MemoryRepository(make());
    await repo.save({ workspaceRoot: ROOT_A, title: "MCP 并发超 6 会批量失败", category: "环境" });

    // 精确重复
    await expect(
      repo.save({ workspaceRoot: ROOT_A, title: "MCP 并发超 6 会批量失败", category: "环境" })
    ).rejects.toThrow(/supersedeId/);
    // 去空白 + 大小写归一后同义
    await expect(
      repo.save({ workspaceRoot: ROOT_A, title: "mcp并发 超6 会批量失败 ", category: "环境" })
    ).rejects.toThrow(/已存在同义记忆/);
    // 错误信息携带既有 id，指引演进而非重复保存
    await expect(
      repo.save({ workspaceRoot: ROOT_A, title: "MCP 并发超 6 会批量失败", category: "环境" })
    ).rejects.toThrow(/id=/);

    // 其他工作区允许同名（作用域隔离）
    const other = await repo.save({
      workspaceRoot: ROOT_B,
      title: "MCP 并发超 6 会批量失败",
      category: "环境",
    });
    expect(other.workspaceRoot).toBe(ROOT_B);
  });

  it.each(drivers)("$name：supersede 演进链——旧条目标记退出召回，校验三种非法目标", async ({ make }) => {
    const repo = new MemoryRepository(make());
    const v1 = await repo.save({ workspaceRoot: ROOT_A, title: "发布用 npm publish", category: "流程" });
    const v2 = await repo.save({
      workspaceRoot: ROOT_A,
      title: "发布用 pnpm publish（monorepo 收敛）",
      category: "流程",
      supersedeId: v1.id,
    });

    const oldItem = await repo.get(v1.id);
    expect(oldItem?.supersededById).toBe(v2.id);

    // 被取代的旧条目退出 digest 与检索
    const digest = await repo.activeDigest(ROOT_A, { touch: false });
    expect(digest.text).toContain("pnpm publish");
    expect(digest.text).not.toContain("发布用 npm publish");
    const hits = await repo.search(ROOT_A, "publish");
    expect(hits.map((h) => h.id)).toEqual([v2.id]);

    // 非法目标：不存在 / 跨工作区 / 已归档
    await expect(
      repo.save({ workspaceRoot: ROOT_A, title: "x", category: "其他", supersedeId: "no-such-id" })
    ).rejects.toThrow(/不存在/);
    const foreign = await repo.save({ workspaceRoot: ROOT_B, title: "外部工作区条目", category: "其他" });
    await expect(
      repo.save({
        workspaceRoot: ROOT_A,
        title: "跨工作区取代",
        category: "其他",
        supersedeId: foreign.id,
      })
    ).rejects.toThrow(/跨工作区/);
    const archived = await repo.save({ workspaceRoot: ROOT_A, title: "即将归档的条目", category: "其他" });
    await repo.forget(archived.id);
    await expect(
      repo.save({
        workspaceRoot: ROOT_A,
        title: "取代已归档条目",
        category: "其他",
        supersedeId: archived.id,
      })
    ).rejects.toThrow(/已归档/);
  });

  it.each(drivers)("$name：activeDigest——最近使用优先排序、id 破平、TTL 跳过、状态过滤", async ({ make }) => {
    const driver = make();
    const repo = new MemoryRepository(driver);
    const base = 1_700_000_000_000;

    // 从旧到新：old（lastUsedAt 40 天前）、mid（最近使用晚于 never 的 createdAt）、never（从未使用，回退 createdAt=base）
    await seed(driver, { title: "旧经验：已被保鲜期跳过", lastUsedAt: base - 40 * DAY });
    await seed(driver, { title: "最近用过：排最前", lastUsedAt: base + 10 * DAY });
    await seed(driver, { title: "从未使用：回退 createdAt", createdAt: base, id: "b-never" });
    await seed(driver, { title: "从未使用：同刻破平", createdAt: base, id: "a-never" });
    await seed(driver, { title: "已暂停：不注入", status: "paused" });
    await seed(driver, { title: "已遗忘：不注入", status: "archived" });
    await seed(driver, { title: "已被取代：不注入", supersededById: "some-newer-id" });

    // ttlDays=0（永不过期）：old 回归；排序 lastUsedAt desc → never 破平按 id 升序（a < b）
    const all = await repo.activeDigest(ROOT_A, { ttlDays: 0, touch: false });
    const lines = all.text.split("\n").filter((l) => l.startsWith("- ["));
    expect(lines).toEqual([
      "- [环境] 最近用过：排最前",
      "- [环境] 从未使用：同刻破平",
      "- [环境] 从未使用：回退 createdAt",
      "- [环境] 旧经验：已被保鲜期跳过",
    ]);
    expect(all.matched).toHaveLength(4);
    expect(all.truncated).toBe(0);

    // ttlDays=30：old（40 天）被跳过
    const fresh = await repo.activeDigest(ROOT_A, { ttlDays: 30, now: base, touch: false });
    expect(fresh.text).not.toContain("已被保鲜期跳过");
    expect(fresh.matched).toHaveLength(3);

    // touch 默认 true：命中条目 lastUsedAt 刷新
    const before = await repo.get(all.matched[0]);
    await repo.activeDigest(ROOT_A, { ttlDays: 0, now: base + DAY });
    const after = await repo.get(all.matched[0]);
    expect(after?.lastUsedAt).toBe(base + DAY);
    expect(before?.lastUsedAt).not.toBe(base + DAY);
  });

  it.each(drivers)("$name：activeDigest——限额含尾行提示（预算收敛 + 提示行下限）", async ({ make }) => {
    const driver = make();
    const repo = new MemoryRepository(driver);
    const base = 1_700_000_000_000;
    const a = await seed(driver, { title: "第一条：占位内容", lastUsedAt: base - 1000 });
    const b = await seed(driver, { title: "第二条：超长标题故意铺满宽度以触发初始截断".repeat(2), lastUsedAt: base - 2000 });

    // 预算 55：第一行（15 字符）+ 提示（38 字符）可共存；第二行（49 字符）初始即截断
    const digest = await repo.activeDigest(ROOT_A, { maxChars: 55, touch: false });
    expect(digest.matched).toEqual([a.id]);
    expect(digest.truncated).toBe(1);
    expect(digest.text).toContain("1 条未展示");
    expect(digest.text).toContain("memory_recall");
    expect(digest.text).not.toContain("第二条");
    expect(digest.text.length).toBeLessThanOrEqual(55); // 限额含提示行

    const bAfter = await repo.get(b.id);
    expect(bAfter?.lastUsedAt).toBe(base - 2000); // 未进 digest，保鲜值不动
    const aAfter = await repo.get(a.id);
    expect(aAfter?.lastUsedAt).toBe(base - 1000); // touch=false 不刷新
  });

  it.each(drivers)("$name：activeDigest——极小预算下保留提示行作为下限", async ({ make }) => {
    const driver = make();
    const repo = new MemoryRepository(driver);
    const base = 1_700_000_000_000;
    await seed(driver, { title: "第一条：占位内容", lastUsedAt: base - 1000 });
    await seed(driver, { title: "第二条：占位内容", lastUsedAt: base - 2000 });

    // 预算 20 连「一行 + 提示」都放不下：收敛到提示行下限（matched=0）
    const digest = await repo.activeDigest(ROOT_A, { maxChars: 20, touch: false });
    expect(digest.matched).toEqual([]);
    expect(digest.truncated).toBe(2);
    expect(digest.text).toContain("2 条未展示");
    expect(digest.text).not.toContain("第一条");
    expect(digest.text).not.toContain("第二条");
  });

  it.each(drivers)("$name：search——大小写不敏感子串、detail 命中、category 过滤、topK、命中即 touch", async ({ make }) => {
    const driver = make();
    const repo = new MemoryRepository(driver);
    const base = 1_700_000_000_000;
    await seed(driver, { title: "Vitest 全局超时要在配置里调", category: "环境", lastUsedAt: base - 1000 });
    await seed(driver, { title: "发布前跑 check:console-css", detail: "产物样式自足性验证用 vitest", category: "流程", lastUsedAt: base - 2000 });
    await seed(driver, { title: "Vitest 但已暂停", status: "paused", category: "环境" });
    await seed(driver, { title: "Vitest 但已被取代", supersededById: "x", category: "环境" });

    const hits = await repo.search(ROOT_A, "VITEST");
    expect(hits).toHaveLength(2); // paused / superseded 不召回
    expect(hits[0].category).toBe("环境"); // 最近使用优先

    const byDetail = await repo.search(ROOT_A, "样式自足");
    expect(byDetail.map((h) => h.title)).toEqual(["发布前跑 check:console-css"]);

    const byCategory = await repo.search(ROOT_A, "vitest", { category: "流程" });
    expect(byCategory.map((h) => h.title)).toEqual(["发布前跑 check:console-css"]);

    const touched = await repo.search(ROOT_A, "check:console-css");
    const touchedEntity = await repo.get(touched[0].id);
    expect(typeof touchedEntity?.lastUsedAt).toBe("number");

    // topK 截断
    const many = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        seed(driver, { title: `topK 样本 ${i}：vitest`, lastUsedAt: base - 3000 - i })
      )
    );
    const limited = await repo.search(ROOT_A, "topK 样本", { topK: 3 });
    expect(limited).toHaveLength(3);
    expect(limited.every((h) => many.map((m) => m.id).includes(h.id))).toBe(true);

    // 空查询不检索
    expect(await repo.search(ROOT_A, "  ")).toEqual([]);
  });

  it.each(drivers)("$name：pause/forget/restore 状态机与守卫", async ({ make }) => {
    const repo = new MemoryRepository(make());
    const item = await repo.save({ workspaceRoot: ROOT_A, title: "状态机样本条目", category: "项目" });

    // 暂停 → 退出 digest/检索 → 恢复
    await repo.setPaused(item.id, true);
    expect((await repo.get(item.id))?.status).toBe("paused");
    const digest = await repo.activeDigest(ROOT_A, { touch: false });
    expect(digest.text).not.toContain("状态机样本条目");
    expect(await repo.search(ROOT_A, "状态机")).toEqual([]);
    await repo.setPaused(item.id, false);
    expect((await repo.get(item.id))?.status).toBe("active");

    // 遗忘（软删）→ 退出清单 → 恢复
    await repo.forget(item.id);
    expect((await repo.get(item.id))?.status).toBe("archived");
    expect(await repo.listByWorkspace(ROOT_A)).toHaveLength(0);
    await repo.restore(item.id);
    expect((await repo.get(item.id))?.status).toBe("active");

    // 守卫：archived 不可暂停；restore 仅对 archived 合法；forget 幂等；不存在报错
    await repo.forget(item.id);
    await expect(repo.setPaused(item.id, true)).rejects.toThrow(/不可暂停/);
    await repo.restore(item.id); // archived → active（撤销遗忘的主路径）
    expect((await repo.get(item.id))?.status).toBe("active");
    await expect(repo.restore(item.id)).rejects.toThrow(/未被遗忘/); // 非 archived 拒绝恢复
    await repo.forget(item.id); // 再次遗忘（幂等口径）
    expect((await repo.get(item.id))?.status).toBe("archived");
    await expect(repo.restore("no-such-id")).rejects.toThrow(/不存在/);
    await expect(repo.forget("no-such-id")).rejects.toThrow(/不存在/);
  });

  it.each(drivers)("$name：replace——改 title/detail/category，updatedAt 刷新，查重排除自身", async ({ make }) => {
    const repo = new MemoryRepository(make());
    const item = await repo.save({
      workspaceRoot: ROOT_A,
      title: "原始标题",
      detail: "原始详情",
      category: "项目",
    });
    const other = await repo.save({ workspaceRoot: ROOT_A, title: "另一条已有标题", category: "项目" });

    await new Promise((r) => setTimeout(r, 5)); // 保证 updatedAt 可观测递增
    const patched = await repo.replace(item.id, {
      title: "改后的标题",
      detail: "",
      category: "偏好",
    });
    expect(patched.title).toBe("改后的标题");
    expect(patched.detail).toBeUndefined(); // 空串 = 清除
    expect(patched.category).toBe("偏好");
    expect(patched.updatedAt).toBeGreaterThan(item.updatedAt);

    // 与其他条目同义 → 拒绝
    await expect(repo.replace(item.id, { title: "另一条已有标题" })).rejects.toThrow(/已存在同义记忆/);
    // 自身原名可原样回写（排除自身后无冲突）
    await expect(repo.replace(other.id, { title: "另一条 已有标题" })).resolves.toBeTruthy();

    // 不存在 / 非法输入
    await expect(repo.replace("no-such-id", { title: "x" })).rejects.toThrow(/不存在/);
    await expect(repo.replace(item.id, { title: "  " })).rejects.toThrow(/不能为空/);
    await expect(repo.replace(item.id, { category: " " })).rejects.toThrow(/不能为空/);
    await expect(
      repo.save({ workspaceRoot: ROOT_A, title: "超长".repeat(101), category: "项目" })
    ).rejects.toThrow(/超限/);
  });

  it("memory 与 sqlite 双驱动同输入产出同形状实体（可互换门禁）", async () => {
    const input = {
      workspaceRoot: ROOT_A,
      title: "双驱动形状一致样本",
      detail: "detail",
      category: "环境",
      sourceSessionId: "sess-9",
    };
    const a = await new MemoryRepository(new MemoryStorageDriver()).save(input);
    const b = await new MemoryRepository(new SQLiteStorageDriver(":memory:")).save(input);
    const { id: _a, createdAt: _ca, updatedAt: _ua, ...restA } = a;
    const { id: _b, createdAt: _cb, updatedAt: _ub, ...restB } = b;
    expect(restA).toEqual(restB);
  });
});
