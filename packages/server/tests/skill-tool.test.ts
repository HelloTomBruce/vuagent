import { describe, expect, it, afterEach } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { SkillRegistry } from "../src/core/skill-registry.js";
import { createSkillTool } from "../src/tools/system/skill-tool.js";
import type { ToolExecutionContext } from "../src/core/types.js";
import type { WorkspaceEntity } from "../src/storage/interfaces.js";

const cleanups: string[] = [];
async function tmpDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "vuagent-skilltool-"));
  cleanups.push(dir);
  return dir;
}

afterEach(async () => {
  while (cleanups.length) {
    const dir = cleanups.pop()!;
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

function makeCtx(rootPath: string, name: string): ToolExecutionContext {
  return {
    toolCallId: "c1",
    args: { name },
    workspace: { rootPath } as WorkspaceEntity,
    actionHub: {} as ToolExecutionContext["actionHub"],
    abortSignal: new AbortController().signal,
  };
}

describe("skill 工具（TASK-095）", () => {
  it("加载已存在技能正文（frontmatter 剥离）", async () => {
    const root = await tmpDir();
    await fs.mkdir(path.join(root, ".vuagent", "skills"), { recursive: true });
    await fs.writeFile(
      path.join(root, ".vuagent", "skills", "greet.md"),
      "---\ndescription: 问候\n---\n正文内容\n第二行\n",
      "utf-8"
    );

    const tool = createSkillTool(new SkillRegistry());
    const result = await tool.execute(makeCtx(root, "greet"));
    expect(result).toBe("正文内容\n第二行\n");
  });

  it("未知技能报错（提示查看目录）", async () => {
    const root = await tmpDir();
    const tool = createSkillTool(new SkillRegistry());
    await expect(tool.execute(makeCtx(root, "missing"))).rejects.toThrow(/不存在或不可用/);
  });

  it("isSkillAllowed 门控：模式技能面拒绝时即使技能正文存在也报错", async () => {
    const root = await tmpDir();
    await fs.mkdir(path.join(root, ".vuagent", "skills"), { recursive: true });
    await fs.writeFile(
      path.join(root, ".vuagent", "skills", "greet.md"),
      "---\ndescription: 问候\n---\n正文内容\n",
      "utf-8"
    );
    const tool = createSkillTool(new SkillRegistry(), {
      isSkillAllowed: (_ctx, name) => name === "other",
    });
    await expect(tool.execute(makeCtx(root, "greet"))).rejects.toThrow(/不在当前模式的可用技能范围/);
  });

  it("空 name 报错", async () => {
    const tool = createSkillTool(new SkillRegistry());
    await expect(tool.execute(makeCtx("/tmp", ""))).rejects.toThrow(/不能为空/);
  });
});
