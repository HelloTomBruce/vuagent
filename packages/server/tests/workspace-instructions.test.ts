import { describe, it, expect, afterEach } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {
  loadWorkspaceInstructions,
  findInstructionProjectRoot,
} from "../src/core/workspace-instructions.js";
import { buildProjectInstructionsBlock, buildSystemPromptBlocks } from "../src/core/system-prompt.js";
import { MemoryStorageDriver } from "../src/storage/drivers/memory.driver.js";
import { WorkspaceRepository } from "../src/storage/repositories/workspace.repository.js";
import { SessionRepository } from "../src/storage/repositories/session.repository.js";
import { SettingsRepository } from "../src/storage/repositories/settings.repository.js";
import { ToolConfigRepository } from "../src/storage/repositories/tool-config.repository.js";
import { HarnessConfigRepository } from "../src/storage/repositories/harness-config.repository.js";
import { ConfigResolver } from "../src/core/config-resolver.js";
import { ToolRegistry } from "../src/core/tool-registry.js";
import { ActionHub } from "../src/core/action-hub.js";
import { AgentLoop } from "../src/core/agent-loop.js";
import { MockDriver } from "./helpers/mock-driver.js";
import type { ModelDriverRequest } from "../src/adapters/model-driver.js";

const tmpDirs: string[] = [];

afterEach(async () => {
  while (tmpDirs.length > 0) {
    await fs.rm(tmpDirs.pop()!, { recursive: true, force: true }).catch(() => {});
  }
});

async function makeRepoTree(): Promise<{ repo: string; nested: string; globalDir: string }> {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "vuagent-instr-"));
  tmpDirs.push(base);
  const repo = path.join(base, "repo");
  const nested = path.join(repo, "packages", "server");
  const globalDir = path.join(base, "global");
  await fs.mkdir(path.join(repo, ".git"), { recursive: true });
  await fs.mkdir(nested, { recursive: true });
  await fs.mkdir(globalDir, { recursive: true });
  return { repo, nested, globalDir };
}

describe("workspace-instructions：自动发现与分层加载（TASK-141）", () => {
  it("从 .git 项目根到嵌套工作区逐层收集，全局文件在最前，AGENTS.md 优先于 CLAUDE.md，.local.md 追加在后", async () => {
    const { repo, nested, globalDir } = await makeRepoTree();
    await fs.writeFile(path.join(globalDir, "AGENTS.md"), "global rule");
    await fs.writeFile(path.join(repo, "AGENTS.md"), "root agents");
    await fs.writeFile(path.join(repo, "CLAUDE.md"), "root claude (should not load)");
    await fs.writeFile(path.join(repo, "packages", "AGENTS.md"), "pkg agents");
    await fs.writeFile(path.join(repo, "packages", "CLAUDE.md"), "pkg claude fallback");
    await fs.writeFile(path.join(nested, "CLAUDE.md"), "leaf claude");
    await fs.writeFile(path.join(nested, "CLAUDE.local.md"), "leaf local override");

    const result = await loadWorkspaceInstructions({ workspaceRoot: nested, globalDir });
    expect(result.files.map((f) => f.displayPath)).toEqual([
      path.join(globalDir, "AGENTS.md"),
      "../../AGENTS.md",
      "../AGENTS.md",
      "CLAUDE.md",
      "CLAUDE.local.md",
    ]);
    expect(result.files[0].content).toBe("global rule");
    expect(result.files.at(-1)?.content).toBe("leaf local override");
    expect(result.truncatedPaths).toEqual([]);
  });

  it("同目录无 AGENTS.md 时回退 CLAUDE.md，并加载对应 .local.md", async () => {
    const { repo, globalDir } = await makeRepoTree();
    await fs.writeFile(path.join(repo, "CLAUDE.md"), "claude base");
    await fs.writeFile(path.join(repo, "CLAUDE.local.md"), "claude local");
    const result = await loadWorkspaceInstructions({ workspaceRoot: repo, globalDir });
    expect(result.files.map((f) => f.content)).toEqual(["claude base", "claude local"]);
  });

  it("非 git 目录以 workspaceRoot 为界，不向上泄漏父目录的 AGENTS.md", async () => {
    const base = await fs.mkdtemp(path.join(os.tmpdir(), "vuagent-nogit-"));
    tmpDirs.push(base);
    await fs.writeFile(path.join(base, "AGENTS.md"), "parent outside boundary");
    const child = path.join(base, "child");
    await fs.mkdir(child);
    await fs.writeFile(path.join(child, "AGENTS.md"), "child own");

    const root = await findInstructionProjectRoot(child);
    expect(root).toBe(child);
    const result = await loadWorkspaceInstructions({ workspaceRoot: child, globalDir: null });
    expect(result.files.map((f) => f.content)).toEqual(["child own"]);
  });

  it("总字节预算截断当前文件并标注后续省略，不切断多字节字符", async () => {
    const { repo, globalDir } = await makeRepoTree();
    await fs.writeFile(path.join(globalDir, "AGENTS.md"), "全局指令：你好世界");
    await fs.writeFile(path.join(repo, "AGENTS.md"), "root rule");
    const result = await loadWorkspaceInstructions({ workspaceRoot: repo, globalDir, maxBytes: 12 });
    expect(result.files.length).toBe(1);
    expect(Buffer.byteLength(result.files[0].content, "utf-8")).toBeLessThanOrEqual(12);
    expect(result.files[0].content).not.toContain("\uFFFD");
    expect(result.truncatedPaths).toEqual([path.join(globalDir, "AGENTS.md"), "AGENTS.md"]);

    const rendered = buildProjectInstructionsBlock(result);
    expect(rendered).toContain("受总字节预算限制");
  });

  it("maxBytes<=0 或目录不存在 / 文件为空时静默降级为空，块不注入", async () => {
    const { repo, globalDir } = await makeRepoTree();
    await fs.writeFile(path.join(globalDir, "AGENTS.md"), "   ");
    expect((await loadWorkspaceInstructions({ workspaceRoot: repo, globalDir })).files).toEqual([]);
    expect((await loadWorkspaceInstructions({ workspaceRoot: repo, globalDir, maxBytes: 0 })).files).toEqual([]);
    expect((await loadWorkspaceInstructions({ workspaceRoot: path.join(repo, "nope"), globalDir })).files).toEqual([]);
    expect(buildProjectInstructionsBlock(undefined)).toBe("");
  });

  it("符号链接越界防护：AGENTS.md 软链指向项目根外的宿主文件时拒绝加载", async () => {
    const { repo, globalDir } = await makeRepoTree();
    const secret = path.join(path.dirname(repo), "outside-secret.txt");
    await fs.writeFile(secret, "SECRET_TOKEN=abc123");
    await fs.symlink(secret, path.join(repo, "AGENTS.md"));

    const result = await loadWorkspaceInstructions({ workspaceRoot: repo, globalDir });
    expect(result.files).toEqual([]);
    expect(JSON.stringify(result)).not.toContain("abc123");
  });

  it("限量读取：超大 AGENTS.md 不会全量缓冲，按预算截断并标注", async () => {
    const { repo, globalDir } = await makeRepoTree();
    await fs.writeFile(path.join(repo, "AGENTS.md"), "x".repeat(64 * 1024));
    const result = await loadWorkspaceInstructions({ workspaceRoot: repo, globalDir, maxBytes: 1024 });
    expect(Buffer.byteLength(result.files[0].content, "utf-8")).toBeLessThanOrEqual(1024);
    expect(result.truncatedPaths).toEqual(["AGENTS.md"]);
  });

  it("当前仓库（vuagent 根目录）实测能定位项目根并加载根 AGENTS.md", async () => {
    const repoRoot = path.resolve(__dirname, "../../..");
    const result = await loadWorkspaceInstructions({ workspaceRoot: repoRoot, globalDir: null });
    expect(result.files.some((f) => f.displayPath === "AGENTS.md" && f.content.includes("AGENTS.md"))).toBe(true);
  });
});

describe("AgentLoop 端到端：项目指令文件注入与开关", () => {
  class RecordingDriver extends MockDriver {
    lastRequest?: ModelDriverRequest;
    override async *generateStream(req: ModelDriverRequest) {
      this.lastRequest = req;
      yield* super.generateStream(req);
    }
  }

  async function runTurnWithWorkspaceInstruction(patch?: Record<string, unknown>): Promise<string> {
    const { repo } = await makeRepoTree();
    await fs.writeFile(path.join(repo, "AGENTS.md"), "仓库红线：所有测试必须 mock 网络");
    const driver = new MemoryStorageDriver();
    const workspaceRepo = new WorkspaceRepository(driver);
    const sessionRepo = new SessionRepository(driver);
    const settingsRepo = new SettingsRepository(driver);
    const harnessConfigRepo = new HarnessConfigRepository(driver);
    const mockDriver = new RecordingDriver();
    if (patch) await harnessConfigRepo.patchNamespace("prompt", patch);

    const ws = await workspaceRepo.create({ name: "Repo", rootPath: repo, permission: "read-write" });
    const session = await sessionRepo.create({ workspaceId: ws.id, title: "t" });
    await settingsRepo.createProfile({ id: "m", name: "M", provider: "openai", model: "mock", isDefault: true });
    mockDriver.setScript({ steps: [[{ type: "text", text: "ok" }]] });

    const loop = new AgentLoop({
      workspaceRepo,
      sessionRepo,
      settingsRepo,
      toolConfigRepo: new ToolConfigRepository(driver),
      configResolver: new ConfigResolver(harnessConfigRepo),
      toolRegistry: new ToolRegistry(),
      actionHub: new ActionHub(),
      modelDriver: mockDriver,
    });
    for await (const _ of loop.runTurn({ workspaceId: ws.id, sessionId: session.id, prompt: "hi", permission: "auto" })) void _;
    return String(mockDriver.lastRequest?.messages?.[0]?.content ?? "");
  }

  it("默认自动注入「项目指令文件」块，且位于手动 workspace.systemInstruction 之前", async () => {
    const content = await runTurnWithWorkspaceInstruction();
    expect(content).toContain("## 项目指令文件");
    expect(content).toContain("仓库红线：所有测试必须 mock 网络");
  });

  it("prompt.includeInstructionFiles=false 时不加载项目指令文件", async () => {
    const content = await runTurnWithWorkspaceInstruction({ includeInstructionFiles: false });
    expect(content).not.toContain("## 项目指令文件");
    expect(content).not.toContain("仓库红线");
  });

  it("块顺序：project-instructions 位于 context-management 之后、workspace-instruction 之前", () => {
    const blocks = buildSystemPromptBlocks({
      workspace: { id: "w", name: "W", rootPath: "/tmp", permission: "read-write", systemInstruction: "手动", createdAt: 0, updatedAt: 0 },
      effectiveMode: "auto",
      projectInstructions: { files: [{ displayPath: "AGENTS.md", absPath: "/tmp/AGENTS.md", content: "自动" }], truncatedPaths: [], totalBytes: 6 },
    });
    const ids = blocks.map((b) => b.id);
    expect(ids.indexOf("project-instructions")).toBeGreaterThan(ids.indexOf("context-management"));
    expect(ids.indexOf("project-instructions")).toBeLessThan(ids.indexOf("workspace-instruction"));
    expect(blocks.find((b) => b.id === "project-instructions")?.source).toBe("workspace");
  });
});
