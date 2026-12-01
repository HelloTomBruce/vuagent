import { describe, expect, it, afterEach, vi } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { SkillRegistry } from "../src/core/skill-registry.js";

const cleanups: string[] = [];
async function tmpDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "vuagent-skills-"));
  cleanups.push(dir);
  return dir;
}

afterEach(async () => {
  while (cleanups.length) {
    const dir = cleanups.pop()!;
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

async function writeFileAt(root: string, rel: string, content: string) {
  const full = path.join(root, rel);
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, content, "utf-8");
}

/** project skill 根：<workspaceRoot>/.vuagent/skills（对齐 DSH .dsh/skills 子目录） */
function projectSkillsDir(workspaceRoot: string): string {
  return path.join(workspaceRoot, ".vuagent", "skills");
}

describe("SkillRegistry", () => {
  it("发现平铺 <name>.md 与目录包 <name>/SKILL.md", async () => {
    const root = await tmpDir();
    const skills = projectSkillsDir(root);
    await writeFileAt(skills, "flat.md", "---\ndescription: 平铺技能\n---\n# body\n");
    await writeFileAt(skills, "dirpkg/SKILL.md", "---\ndescription: 目录包技能\n---\n# body\n");

    const reg = new SkillRegistry();
    const list = await reg.list(root);
    const names = list.map((s) => s.name).sort();
    expect(names).toEqual(["dirpkg", "flat"]);
    expect(list.find((s) => s.name === "flat")!.description).toBe("平铺技能");
  });

  it("缺 description 或 disable-model-invocation:true 的跳过", async () => {
    const root = await tmpDir();
    const skills = projectSkillsDir(root);
    await writeFileAt(skills, "nodesc.md", "# 无 description\n");
    await writeFileAt(
      skills,
      "disabled.md",
      "---\ndescription: 被禁用\ndisable-model-invocation: true\n---\n# body\n"
    );
    await writeFileAt(skills, "ok.md", "---\ndescription: 正常\n---\n# body\n");

    const reg = new SkillRegistry();
    const list = await reg.list(root);
    expect(list.map((s) => s.name)).toEqual(["ok"]);
  });

  it("非 kebab-case 名跳过", async () => {
    const root = await tmpDir();
    const skills = projectSkillsDir(root);
    await writeFileAt(skills, "Bad_Name.md", "---\ndescription: 非法名\n---\n# body\n");
    await writeFileAt(skills, "good-name.md", "---\ndescription: 合法名\n---\n# body\n");

    const reg = new SkillRegistry();
    const list = await reg.list(root);
    expect(list.map((s) => s.name)).toEqual(["good-name"]);
  });

  it("分层覆盖：同名 project 覆盖 user", async () => {
    const projectRoot = await tmpDir();
    const userRoot = await tmpDir();
    await writeFileAt(projectSkillsDir(projectRoot), "dup.md", "---\ndescription: project 版\n---\n# body\n");
    await writeFileAt(userRoot, "dup.md", "---\ndescription: user 版\n---\n# body\n");

    const reg = new SkillRegistry({ userSkillsDir: userRoot });
    const list = await reg.list(projectRoot);
    const dup = list.find((s) => s.name === "dup");
    expect(dup!.description).toBe("project 版");
    expect(dup!.source).toBe("project");
  });

  it("get 加载正文（frontmatter 剥离）与未知技能返回 undefined", async () => {
    const root = await tmpDir();
    await writeFileAt(
      projectSkillsDir(root),
      "greet.md",
      "---\ndescription: 问候\n---\n这是正文\n第二行\n"
    );

    const reg = new SkillRegistry();
    const body = await reg.get("greet", root);
    expect(body).toBe("这是正文\n第二行\n");
    expect(await reg.get("missing", root)).toBeUndefined();
  });

  it("根目录不存在时 list 返回空数组（fail-open）", async () => {
    const reg = new SkillRegistry();
    const list = await reg.list("/nonexistent/root/xyz");
    expect(list).toEqual([]);
  });

  it("description 超长截断到 500", async () => {
    const root = await tmpDir();
    await writeFileAt(
      projectSkillsDir(root),
      "long.md",
      `---\ndescription: ${"a".repeat(600)}\n---\n# body\n`
    );
    const reg = new SkillRegistry();
    const list = await reg.list(root);
    expect(list[0].description.length).toBe(500);
  });

  it("评审 N2：高层禁用遮蔽下层同名技能（get 不穿透）", async () => {
    const projectRoot = await tmpDir();
    const userRoot = await tmpDir();
    await writeFileAt(
      projectSkillsDir(projectRoot),
      "dup.md",
      "---\ndescription: 被禁用\ndisable-model-invocation: true\n---\nproject 正文\n"
    );
    await writeFileAt(userRoot, "dup.md", "---\ndescription: user 层\n---\nuser 正文\n");

    const reg = new SkillRegistry({ userSkillsDir: userRoot });
    // 目录不出现被禁用的 project 技能
    expect((await reg.list(projectRoot)).map((s) => s.name)).toEqual([]);
    // get 不穿透到 user 层同名技能——禁用是「该名字被认领且关闭」
    expect(await reg.get("dup", projectRoot)).toBeUndefined();
  });

  it("评审 C2：签名命中零文件读取；内容变更（mtime 推移）自动重扫", async () => {
    const root = await tmpDir();
    const skills = projectSkillsDir(root);
    await writeFileAt(skills, "greet.md", "---\ndescription: v1\n---\n正文 v1\n");
    const reg = new SkillRegistry();

    const spy = vi.spyOn(fs, "readFile");
    const first = await reg.list(root);
    expect(first.map((s) => s.description)).toEqual(["v1"]);
    const readsAfterFirst = spy.mock.calls.length;
    expect(readsAfterFirst).toBeGreaterThan(0);

    // 签名（路径+mtime+size）未变 → 缓存命中 → 零 readFile
    await reg.list(root);
    expect(spy.mock.calls.length).toBe(readsAfterFirst);

    // 内容编辑推 mtime → 签名失配 → 重扫并反映新 description
    await new Promise((r) => setTimeout(r, 20)); // 确保 mtime 可分辨
    await writeFileAt(skills, "greet.md", "---\ndescription: v2\n---\n正文 v2\n");
    const third = await reg.list(root);
    expect(third.map((s) => s.description)).toEqual(["v2"]);
    spy.mockRestore();
  });

  it("评审 F2：VUAGENT_USER_SKILLS_DIR 覆盖用户级根目录", async () => {
    const envRoot = await tmpDir();
    await writeFileAt(envRoot, "env-skill.md", "---\ndescription: 来自 env\n---\n正文\n");
    const prev = process.env.VUAGENT_USER_SKILLS_DIR;
    process.env.VUAGENT_USER_SKILLS_DIR = envRoot;
    try {
      const workspaceRoot = await tmpDir(); // project 层为空
      const reg = new SkillRegistry();
      const list = await reg.list(workspaceRoot);
      expect(list.map((s) => s.name)).toEqual(["env-skill"]);
      expect((await reg.get("env-skill", workspaceRoot))?.trim()).toBe("正文");
    } finally {
      if (prev === undefined) delete process.env.VUAGENT_USER_SKILLS_DIR;
      else process.env.VUAGENT_USER_SKILLS_DIR = prev;
    }
  });

  it("生态互通：用户级 ~/.agents/skills 双根（同名 .vuagent 根优先；env 覆盖时不扫生态根）", async () => {
    const fakeHome = await tmpDir();
    await writeFileAt(path.join(fakeHome, ".vuagent", "skills"), "dup.md", "---\ndescription: vuagent 根版\n---\n# body\n");
    await writeFileAt(path.join(fakeHome, ".agents", "skills"), "dup.md", "---\ndescription: agents 根版\n---\n# body\n");
    await writeFileAt(path.join(fakeHome, ".agents", "skills"), "only-agents.md", "---\ndescription: 仅 agents 根\n---\n# body\n");

    const prevEnv = process.env.VUAGENT_USER_SKILLS_DIR;
    delete process.env.VUAGENT_USER_SKILLS_DIR;
    const spy = vi.spyOn(os, "homedir").mockReturnValue(fakeHome);
    try {
      const root = await tmpDir(); // project 层为空
      const reg = new SkillRegistry();
      const list = await reg.list(root);
      const byName = Object.fromEntries(list.map((s) => [s.name, s]));
      expect(list.map((s) => s.name).sort()).toEqual(["dup", "only-agents"]);
      expect(byName["dup"].description).toBe("vuagent 根版"); // 同名 vuagent 根优先
      expect(byName["only-agents"].source).toBe("user");
      expect((await reg.get("only-agents", root))?.trim()).toBe("# body");
    } finally {
      spy.mockRestore();
      if (prevEnv === undefined) delete process.env.VUAGENT_USER_SKILLS_DIR;
      else process.env.VUAGENT_USER_SKILLS_DIR = prevEnv;
    }
  });

  it("生态互通：项目级 .agents/skills（source 仍为 project，同名 .vuagent 优先）", async () => {
    const root = await tmpDir();
    await writeFileAt(path.join(root, ".vuagent", "skills"), "dup.md", "---\ndescription: vuagent 版\n---\n# body\n");
    await writeFileAt(path.join(root, ".agents", "skills"), "dup.md", "---\ndescription: agents 版\n---\n# body\n");
    await writeFileAt(path.join(root, ".agents", "skills"), "from-agents.md", "---\ndescription: agents 项目技能\n---\n# body\n");

    const reg = new SkillRegistry();
    const list = await reg.list(root);
    const byName = Object.fromEntries(list.map((s) => [s.name, s]));
    expect(list.map((s) => s.name).sort()).toEqual(["dup", "from-agents"]);
    expect(byName["dup"].description).toBe("vuagent 版");
    expect(byName["from-agents"].source).toBe("project");
  });

  it("跨层重复裁决：高层启用 + 低层文件禁用同名 → 高层技能可用（低层禁用不回溯遮蔽）", async () => {
    const projectRoot = await tmpDir();
    const userRoot = await tmpDir();
    await writeFileAt(projectSkillsDir(projectRoot), "dup.md", "---\ndescription: project 启用版\n---\nproject 正文\n");
    await writeFileAt(
      userRoot,
      "dup.md",
      "---\ndescription: user 禁用版\ndisable-model-invocation: true\n---\nuser 正文\n"
    );

    const reg = new SkillRegistry({ userSkillsDir: userRoot });
    const list = await reg.list(projectRoot);
    expect(list.map((s) => s.name)).toEqual(["dup"]);
    expect(list[0].description).toBe("project 启用版");
    // get 同源：加载的是 project 层正文
    expect((await reg.get("dup", projectRoot))?.trim()).toBe("project 正文");
  });

  it("层内重复：目录包 + 平铺同名并存 → 全 surfaces 只出现一次且取目录包（与 get 同源）", async () => {
    const root = await tmpDir();
    const skills = projectSkillsDir(root);
    await writeFileAt(skills, "dup/SKILL.md", "---\ndescription: 目录包版\n---\n目录包正文\n");
    await writeFileAt(skills, "dup.md", "---\ndescription: 平铺版\n---\n平铺正文\n");

    const reg = new SkillRegistry();
    const list = await reg.list(root);
    expect(list).toHaveLength(1); // 不出现两次
    expect(list[0].description).toBe("目录包版");
    const catalog = await reg.catalog(root);
    expect(catalog).toHaveLength(1);
    expect(catalog[0].description).toBe("目录包版");
    expect((await reg.get("dup", root))?.trim()).toBe("目录包正文");
  });

  it("跨层重复：project 与 user 层同名启用技能 → 目录与模型目录均只出现一次（取高层）", async () => {
    const projectRoot = await tmpDir();
    const userRoot = await tmpDir();
    await writeFileAt(projectSkillsDir(projectRoot), "dup.md", "---\ndescription: project 版\n---\n# body\n");
    await writeFileAt(userRoot, "dup.md", "---\ndescription: user 版\n---\n# body\n");
    await writeFileAt(userRoot, "other.md", "---\ndescription: 其他\n---\n# body\n");

    const reg = new SkillRegistry({ userSkillsDir: userRoot });
    const list = await reg.list(projectRoot);
    expect(list.map((s) => s.name)).toEqual(["dup", "other"]);
    expect(list.filter((s) => s.name === "dup")).toHaveLength(1);
    expect(list.find((s) => s.name === "dup")!.description).toBe("project 版");
    const catalog = await reg.catalog(projectRoot);
    expect(catalog.filter((s) => s.name === "dup")).toHaveLength(1);
  });

  it("评审 R3：catalog(null) = 显式全局层，不解析相对 project 根（不触达进程 CWD 下的 .vuagent/.agents）", async () => {
    const userRoot = await tmpDir();
    await writeFileAt(userRoot, "u1.md", "---\ndescription: 用户技能\n---\n# body\n");

    const spy = vi.spyOn(fs, "readdir");
    const reg = new SkillRegistry({ userSkillsDir: userRoot });
    const catalog = await reg.catalog(null);
    // 仅 user 层
    expect(catalog.map((s) => s.name)).toEqual(["u1"]);
    // 没有任何以相对路径 ".vuagent/..." / ".agents/..." 开头的 readdir（R3：空 workspaceRoot
    // 会 join 出相对路径按进程 CWD 解析，把服务进程工作目录下的技能误标为 project 层）
    const relativeRootCalls = spy.mock.calls.filter(
      ([p]) => typeof p === "string" && !path.isAbsolute(p)
    );
    expect(relativeRootCalls).toHaveLength(0);
    spy.mockRestore();
  });
});
