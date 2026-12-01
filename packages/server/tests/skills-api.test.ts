/**
 * 技能目录与启停 API（TASK-097 技能设置页）：
 * - GET /api/skills?workspaceId= 合并目录（project+user+bundled）+ 启停态 +
 *   文件级禁用标记；缺 workspaceId 仅全局层（user/bundled）；
 * - PATCH /api/skills/:name 运行时启停（持久化 skill_configs + registry 内存态），
 *   重启（同 driver 重建 server）后保持；
 * - 文件级禁用（disable-model-invocation）优先：400 不可经设置页启用；
 * - registry.list()/get() 运行时禁用过滤（模型侧下一轮生效）。
 */
import { describe, expect, it, afterEach } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHarnessServer } from "../src/server.js";
import { SkillRegistry } from "../src/core/skill-registry.js";
import { MemoryStorageDriver } from "../src/storage/drivers/memory.driver.js";

const cleanups: string[] = [];
async function tmpDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "vuagent-skills-api-"));
  cleanups.push(dir);
  return dir;
}

afterEach(async () => {
  while (cleanups.length) {
    const dir = cleanups.pop()!;
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

async function writeSkill(root: string, rel: string, content: string) {
  const full = path.join(root, rel);
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, content, "utf-8");
}

interface SkillItem {
  name: string;
  description: string;
  source: "project" | "user" | "bundled";
  fileDisabled: boolean;
  enabled: boolean;
}

async function boot() {
  const userSkillsDir = await tmpDir();
  const projectRoot = await tmpDir();
  await writeSkill(userSkillsDir, "alpha.md", "---\ndescription: 技能 A\n---\nA 正文\n");
  await writeSkill(
    userSkillsDir,
    "beta.md",
    "---\ndescription: 技能 B\ndisable-model-invocation: true\n---\nB 正文\n"
  );
  await writeSkill(projectRoot, ".vuagent/skills/gamma.md", "---\ndescription: 技能 G\n---\nG 正文\n");

  const driver = new MemoryStorageDriver();
  const registry = new SkillRegistry({ userSkillsDir });
  const { app } = createHarnessServer({ storageDriver: driver, skillRegistry: registry });

  const res = await app.request("/api/workspaces", {
    method: "POST",
    body: JSON.stringify({ name: "ws", rootPath: projectRoot }),
  });
  const ws = (await res.json()) as { id: string };

  return { app, driver, registry, userSkillsDir, projectRoot, workspaceId: ws.id };
}

describe("GET /api/skills（TASK-097）", () => {
  it("带 workspaceId：合并目录（project+user）+ 来源徽标 + 启停态 + 文件级禁用标记", async () => {
    const { app, workspaceId } = await boot();
    const res = await app.request(`/api/skills?workspaceId=${workspaceId}`);
    expect(res.status).toBe(200);
    const skills = (await res.json()) as SkillItem[];
    const byName = Object.fromEntries(skills.map((s) => [s.name, s]));
    expect(skills.map((s) => s.name)).toEqual(["alpha", "beta", "gamma"]);
    expect(byName.alpha).toMatchObject({ source: "user", enabled: true, fileDisabled: false });
    // 文件级禁用：标记 + 锁定禁用态
    expect(byName.beta).toMatchObject({ source: "user", enabled: false, fileDisabled: true });
    expect(byName.gamma).toMatchObject({ source: "project", enabled: true, fileDisabled: false });
  });

  it("缺 workspaceId：仅全局层（user/bundled），project 层不出现", async () => {
    const { app } = await boot();
    const res = await app.request("/api/skills");
    const skills = (await res.json()) as SkillItem[];
    expect(skills.map((s) => s.name)).toEqual(["alpha", "beta"]);
  });

  it("未知 workspaceId → 404", async () => {
    const { app } = await boot();
    const res = await app.request("/api/skills?workspaceId=nope");
    expect(res.status).toBe(404);
  });
});

describe("PATCH /api/skills/:name（TASK-097）", () => {
  it("禁用 → 200；模型侧 list()/get() 即刻排除；GET enabled=false", async () => {
    const { app, registry, workspaceId, projectRoot } = await boot();
    const res = await app.request("/api/skills/alpha", {
      method: "PATCH",
      body: JSON.stringify({ enabled: false }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ name: "alpha", enabled: false });

    // 模型侧即刻生效（同一 registry 实例）
    const names = (await registry.list(projectRoot)).map((s) => s.name);
    expect(names).toEqual(["gamma"]); // alpha 被运行时禁用，beta 文件级禁用
    expect(await registry.get("alpha", projectRoot)).toBeUndefined();

    const get = await app.request(`/api/skills?workspaceId=${workspaceId}`);
    const skills = (await get.json()) as SkillItem[];
    expect(skills.find((s) => s.name === "alpha")!.enabled).toBe(false);
  });

  it("重新启用 → 200；回到目录", async () => {
    const { app, registry, projectRoot } = await boot();
    await app.request("/api/skills/alpha", {
      method: "PATCH",
      body: JSON.stringify({ enabled: false }),
    });
    const res = await app.request("/api/skills/alpha", {
      method: "PATCH",
      body: JSON.stringify({ enabled: true }),
    });
    expect(res.status).toBe(200);
    expect((await registry.list(projectRoot)).map((s) => s.name)).toEqual(["alpha", "gamma"]);
  });

  it("持久化：同 driver 重建 server（模拟重启）后禁用态保持", async () => {
    const { app, driver, userSkillsDir, projectRoot } = await boot();
    await app.request("/api/skills/alpha", {
      method: "PATCH",
      body: JSON.stringify({ enabled: false }),
    });

    const registry2 = new SkillRegistry({ userSkillsDir });
    const { app: app2 } = createHarnessServer({ storageDriver: driver, skillRegistry: registry2 });
    // alpha 是 user 层技能——全局层查询即可验证禁用态保持
    const res = await app2.request("/api/skills");
    const skills = (await res.json()) as SkillItem[];
    expect(skills.find((s) => s.name === "alpha")!.enabled).toBe(false);
    // 模型侧同样保持
    expect((await registry2.list(projectRoot)).map((s) => s.name)).toEqual(["gamma"]);
  });

  it("文件级禁用的技能不可被启用 → 400", async () => {
    const { app } = await boot();
    const res = await app.request("/api/skills/beta", {
      method: "PATCH",
      body: JSON.stringify({ enabled: true }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain("disable-model-invocation");
  });

  it("非法 body（缺 enabled / 非 boolean / 未知字段）→ 400；未知 workspaceId → 404", async () => {
    const { app } = await boot();
    const bad1 = await app.request("/api/skills/alpha", { method: "PATCH", body: "{}" });
    expect(bad1.status).toBe(400);
    const bad2 = await app.request("/api/skills/alpha", {
      method: "PATCH",
      body: JSON.stringify({ enabled: "yes" }),
    });
    expect(bad2.status).toBe(400);
    const bad3 = await app.request("/api/skills/alpha", {
      method: "PATCH",
      body: JSON.stringify({ enabled: true, extra: 1 }),
    });
    expect(bad3.status).toBe(400);
    const bad4 = await app.request("/api/skills/alpha?workspaceId=nope", {
      method: "PATCH",
      body: JSON.stringify({ enabled: false }),
    });
    expect(bad4.status).toBe(404);
  });
});
