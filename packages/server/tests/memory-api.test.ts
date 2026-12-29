/**
 * 工作区记忆管理面 API（TASK-180，设计 workspace-memory-design.md §5.4）：
 * GET /api/memory?workspaceId、PATCH /api/memory/:id（edit）、
 * POST /api/memory/:id/pause|resume|forget|restore——
 * 仓储类型化错误（MemoryRepoError.status）映射 400/404/409；数据按 workspace.rootPath 作用域。
 */
import { describe, it, expect } from "vitest";
import { createHarnessServer } from "../src/server.js";

const H = { "Content-Type": "application/json", Origin: "http://localhost:5173" };

describe("记忆管理面 API（TASK-180）", () => {
  it("GET /api/memory：按工作区返回清单（缺参/未知工作区 404）；archived 不在清单", async () => {
    const { app, workspaceRepo, memoryRepo } = createHarnessServer({ dbPath: ":memory:" });
    const ws = await workspaceRepo.create({ name: "ws", rootPath: "/tmp/mem-api", permission: "read-write" });
    await memoryRepo.save({ workspaceRoot: "/tmp/mem-api", title: "样本条目甲", category: "环境" });
    await memoryRepo.save({ workspaceRoot: "/tmp/mem-api", title: "样本条目乙", category: "偏好" });
    await memoryRepo.save({ workspaceRoot: "/tmp/other", title: "其他工作区条目", category: "项目" });

    const noWs = await app.request("/api/memory", { headers: H });
    expect(noWs.status).toBe(404);
    const badWs = await app.request(`/api/memory?workspaceId=no-such`, { headers: H });
    expect(badWs.status).toBe(404);

    const res = await app.request(`/api/memory?workspaceId=${ws.id}`, { headers: H });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { workspaceId: string; memories: Array<{ id: string; title: string }> };
    expect(body.workspaceId).toBe(ws.id);
    // 集合比较（中文标题的 unicode 序：乙 < 甲，勿用数组序断言）
    expect(new Set(body.memories.map((m) => m.title))).toEqual(
      new Set(["样本条目甲", "样本条目乙"])
    );
    expect(body.memories.every((m) => m.id)).toBe(true);
  });

  it("PATCH /api/memory/:id：编辑回写；同义冲突 409；不存在 404", async () => {
    const { app, workspaceRepo, memoryRepo } = createHarnessServer({ dbPath: ":memory:" });
    await workspaceRepo.create({ name: "ws", rootPath: "/tmp/mem-api-2", permission: "read-write" });
    const item = await memoryRepo.save({ workspaceRoot: "/tmp/mem-api-2", title: "原始标题", category: "项目" });
    await memoryRepo.save({ workspaceRoot: "/tmp/mem-api-2", title: "既有另一条", category: "项目" });

    const ok = await app.request(`/api/memory/${item.id}`, {
      method: "PATCH",
      headers: H,
      body: JSON.stringify({ title: "改后标题", detail: "补充说明", category: "偏好" }),
    });
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as { memory: { title: string; detail?: string; category: string } };
    expect(body.memory).toMatchObject({ title: "改后标题", detail: "补充说明", category: "偏好" });

    const conflict = await app.request(`/api/memory/${item.id}`, {
      method: "PATCH",
      headers: H,
      body: JSON.stringify({ title: "既有另一条" }),
    });
    expect(conflict.status).toBe(409);
    expect(((await conflict.json()) as { error: string }).error).toContain("已存在同义记忆");

    const missing = await app.request(`/api/memory/no-such-id`, {
      method: "PATCH",
      headers: H,
      body: JSON.stringify({ title: "x" }),
    });
    expect(missing.status).toBe(404);
  });

  it("POST pause/resume/forget/restore：状态机经 API 往返；非法迁移 409", async () => {
    const { app, workspaceRepo, memoryRepo } = createHarnessServer({ dbPath: ":memory:" });
    const ws = await workspaceRepo.create({ name: "ws", rootPath: "/tmp/mem-api-3", permission: "read-write" });
    const item = await memoryRepo.save({ workspaceRoot: "/tmp/mem-api-3", title: "状态机 API 样本", category: "流程" });

    const paused = await app.request(`/api/memory/${item.id}/pause`, { method: "POST", headers: H });
    expect(paused.status).toBe(200);
    expect(((await paused.json()) as { memory: { status: string } }).memory.status).toBe("paused");

    const resumed = await app.request(`/api/memory/${item.id}/resume`, { method: "POST", headers: H });
    expect(((await resumed.json()) as { memory: { status: string } }).memory.status).toBe("active");

    // 非 archived 不可 restore → 409
    const restoreActive = await app.request(`/api/memory/${item.id}/restore`, { method: "POST", headers: H });
    expect(restoreActive.status).toBe(409);

    const forgotten = await app.request(`/api/memory/${item.id}/forget`, { method: "POST", headers: H });
    expect(((await forgotten.json()) as { memory: { status: string } }).memory.status).toBe("archived");

    // archived 退出 GET 清单；不可 pause（409）；restore 回 active 后重新可见
    const list = await app.request(`/api/memory?workspaceId=${ws.id}`, { headers: H });
    expect(((await list.json()) as { memories: unknown[] }).memories).toHaveLength(0);

    const pauseArchived = await app.request(`/api/memory/${item.id}/pause`, { method: "POST", headers: H });
    expect(pauseArchived.status).toBe(409);

    const restored = await app.request(`/api/memory/${item.id}/restore`, { method: "POST", headers: H });
    expect(((await restored.json()) as { memory: { status: string } }).memory.status).toBe("active");

    const listAgain = await app.request(`/api/memory?workspaceId=${ws.id}`, { headers: H });
    expect(((await listAgain.json()) as { memories: unknown[] }).memories).toHaveLength(1);

    const missing = await app.request(`/api/memory/no-such-id/forget`, { method: "POST", headers: H });
    expect(missing.status).toBe(404);
  });

  it("listByWorkspace：GET 顺序为最近使用优先（面板排序口径与服务端一致）", async () => {
    const { app, workspaceRepo, memoryRepo } = createHarnessServer({ dbPath: ":memory:" });
    const ws = await workspaceRepo.create({ name: "ws", rootPath: "/tmp/mem-api-4", permission: "read-write" });
    const a = await memoryRepo.save({ workspaceRoot: "/tmp/mem-api-4", title: "较早使用", category: "环境" });
    await memoryRepo.save({ workspaceRoot: "/tmp/mem-api-4", title: "从未使用", category: "环境" });
    await memoryRepo.touchMany("/tmp/mem-api-4", [a.id], Date.now() + 5_000);

    const res = await app.request(`/api/memory?workspaceId=${ws.id}`, { headers: H });
    const body = (await res.json()) as { memories: Array<{ title: string }> };
    expect(body.memories[0].title).toBe("较早使用");
  });

  it("PATCH 严格类型：非字符串字段 400；疑似凭据拒绝（面板与工具同口径）", async () => {
    const { app, memoryRepo } = createHarnessServer({ dbPath: ":memory:" });
    const item = await memoryRepo.save({ workspaceRoot: "/tmp/mem-api-2b", title: "严格校验样本", category: "项目" });

    const badType = await app.request(`/api/memory/${item.id}`, {
      method: "PATCH",
      headers: H,
      body: JSON.stringify({ title: 123 }),
    });
    expect(badType.status).toBe(400);
    expect(((await badType.json()) as { error: string }).error).toContain("必须为字符串");

    const secret = await app.request(`/api/memory/${item.id}`, {
      method: "PATCH",
      headers: H,
      body: JSON.stringify({ detail: "Authorization: Bearer abcdefghijklmnopqrstuv" }),
    });
    expect(secret.status).toBe(400);
    expect(((await secret.json()) as { error: string }).error).toContain("拒绝保存");
    // 拒绝式：未落库
    expect((await memoryRepo.get(item.id))?.detail).toBeUndefined();
  });

  it("GET 读侧打码：历史脏数据不出明文（第二道防线）", async () => {
    const { app, workspaceRepo, driver } = createHarnessServer({ dbPath: ":memory:" });
    const ws = await workspaceRepo.create({ name: "ws", rootPath: "/tmp/mem-api-5", permission: "read-write" });
    // 直接铺脏数据（模拟脱敏规则升级前入库的条目）
    await driver.set("memory_items", "dirty-1", {
      id: "dirty-1",
      workspaceRoot: "/tmp/mem-api-5",
      title: "网关密钥形如 sk-abcdefghijklmnopqrstuvwx",
      category: "环境",
      status: "active",
      confidence: 80,
      createdAt: 1,
      updatedAt: 1,
    });

    const res = await app.request(`/api/memory?workspaceId=${ws.id}`, { headers: H });
    const body = (await res.json()) as { memories: Array<{ title: string }> };
    expect(body.memories[0].title).not.toContain("sk-abcdefghijklmnopqrstuvwx");
    expect(body.memories[0].title).toContain("****");
  });
});
