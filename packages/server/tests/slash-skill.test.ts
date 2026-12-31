/**
 * 斜杠技能调用（TASK-098）：提示词以 /name 开头且该名字是可用技能时，
 * 服务端在历史之后、本轮 user 消息之前注入技能正文（确定性生效）。
 * 覆盖：命中注入与位置 / 未知技能透传 / 非开头不注入 / 运行时禁用透传。
 */
import { describe, expect, it, afterEach } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AgentLoop } from "../src/core/agent-loop.js";
import { SkillRegistry } from "../src/core/skill-registry.js";
import { SLASH_SKILL_INJECTION_PREFIX } from "../src/core/history-builder.js";
import { MemoryStorageDriver } from "../src/storage/drivers/memory.driver.js";
import { WorkspaceRepository } from "../src/storage/repositories/workspace.repository.js";
import { SessionRepository } from "../src/storage/repositories/session.repository.js";
import { SettingsRepository } from "../src/storage/repositories/settings.repository.js";
import { CheckpointRepository } from "../src/storage/repositories/checkpoint.repository.js";
import { ToolRegistry } from "../src/core/tool-registry.js";
import { ActionHub } from "../src/core/action-hub.js";
import { ToolConfigRepository } from "../src/storage/repositories/tool-config.repository.js";
import { MockDriver } from "./helpers/mock-driver.js";
import type { ModelDriverRequest } from "../src/adapters/model-driver.js";
import type { HarnessStreamEvent } from "../src/core/types.js";
import type { ChatMessage } from "../src/core/context-compactor.js";

const cleanups: string[] = [];
async function tmpDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "vuagent-slash-"));
  cleanups.push(dir);
  return dir;
}

afterEach(async () => {
  while (cleanups.length) {
    const dir = cleanups.pop()!;
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

class RecordingMockDriver extends MockDriver {
  lastRequest?: ModelDriverRequest;
  override async *generateStream(req: ModelDriverRequest) {
    this.lastRequest = req;
    yield* super.generateStream(req);
  }
}

async function boot(opts: { prompt: string; disableGreet?: boolean; modeSkills?: { enabled?: string[]; disabled?: string[] } }) {
  const root = await tmpDir();
  const skillsDir = path.join(root, ".vuagent", "skills");
  await fs.mkdir(skillsDir, { recursive: true });
  await fs.writeFile(
    path.join(skillsDir, "greet.md"),
    "---\ndescription: 问候\n---\n问候步骤：1) 微笑 2) 说你好\n",
    "utf-8"
  );

  const registry = new SkillRegistry();
  if (opts.disableGreet) registry.setDisabledNames(["greet"]);

  const driver = new MemoryStorageDriver();
  const workspaceRepo = new WorkspaceRepository(driver);
  const sessionRepo = new SessionRepository(driver);
  const settingsRepo = new SettingsRepository(driver);
  const ws = await workspaceRepo.create({ name: "w", rootPath: root, permission: "read-write" });
  const session = await sessionRepo.create({ workspaceId: ws.id, permission: "auto" });
  await settingsRepo.createProfile({
    id: "test-model",
    name: "Test Model",
    provider: "openai",
    model: "test-mock-model",
    isDefault: true,
  });

  const mock = new RecordingMockDriver();
  mock.setScript({ steps: [[{ type: "text", text: "收到" }]] });

  const loop = new AgentLoop({
    workspaceRepo,
    sessionRepo,
    settingsRepo,
    toolConfigRepo: new ToolConfigRepository(driver),
    toolRegistry: new ToolRegistry(),
    actionHub: new ActionHub(),
    modelDriver: mock,
    skillRegistry: registry,
    modeRefs: async () => (opts.modeSkills ? { skills: opts.modeSkills } : {}),
  });

  const events: HarnessStreamEvent[] = [];
  for await (const evt of loop.runTurn({
    workspaceId: ws.id,
    sessionId: session.id,
    prompt: opts.prompt,
    permission: "auto",
  })) {
    events.push(evt);
  }
  return { events, messages: (mock.lastRequest?.messages ?? []) as ChatMessage[] };
}

/** 评审 R2 回归底座：带 checkpointsRepo（W2 单快照回放路径）+ 可连续跑多轮 */
async function bootMultiTurn(opts: { disableGreet?: boolean } = {}) {
  const root = await tmpDir();
  const skillsDir = path.join(root, ".vuagent", "skills");
  await fs.mkdir(skillsDir, { recursive: true });
  await fs.writeFile(
    path.join(skillsDir, "greet.md"),
    "---\ndescription: 问候\n---\n问候步骤：1) 微笑 2) 说你好\n",
    "utf-8"
  );

  const registry = new SkillRegistry();
  if (opts.disableGreet) registry.setDisabledNames(["greet"]);

  const driver = new MemoryStorageDriver();
  const workspaceRepo = new WorkspaceRepository(driver);
  const sessionRepo = new SessionRepository(driver);
  const settingsRepo = new SettingsRepository(driver);
  const ws = await workspaceRepo.create({ name: "w", rootPath: root, permission: "read-write" });
  const session = await sessionRepo.create({ workspaceId: ws.id, permission: "auto" });
  await settingsRepo.createProfile({
    id: "test-model",
    name: "Test Model",
    provider: "openai",
    model: "test-mock-model",
    isDefault: true,
  });

  const mock = new RecordingMockDriver();
  mock.setScript({
    steps: [
      [{ type: "text", text: "A 完成" }],
      [{ type: "text", text: "B 完成" }],
    ],
  });

  const loop = new AgentLoop({
    workspaceRepo,
    sessionRepo,
    settingsRepo,
    checkpointsRepo: new CheckpointRepository(driver), // 启用单快照回放（生产 W2 路径）
    toolConfigRepo: new ToolConfigRepository(driver),
    toolRegistry: new ToolRegistry(),
    actionHub: new ActionHub(),
    modelDriver: mock,
    skillRegistry: registry,
  });

  async function run(prompt: string): Promise<ChatMessage[]> {
    for await (const _evt of loop.runTurn({
      workspaceId: ws.id,
      sessionId: session.id,
      prompt,
      permission: "auto",
    })) {
      // 消费事件流
    }
    return (mock.lastRequest?.messages ?? []) as ChatMessage[];
  }

  return { run };
}

describe("斜杠技能调用（TASK-098）", () => {
  it("提示词以 /greet 开头 → 技能正文注入历史之后、本轮提问之前", async () => {
    const { messages } = await boot({ prompt: "/greet 向用户问好" });
    const injectedIdx = messages.findIndex((m) =>
      String(m.content).includes("用户通过 /greet 调用了技能")
    );
    expect(injectedIdx).toBeGreaterThan(0); // 存在且在 system 之后
    const injected = String(messages[injectedIdx].content);
    expect(injected).toContain("问候步骤"); // 技能正文（frontmatter 已剥离）
    // 位置：注入消息之后紧随本轮提问
    const last = messages[messages.length - 1];
    expect(last.role).toBe("user");
    expect(last.content).toBe("/greet 向用户问好");
    expect(injectedIdx).toBe(messages.length - 2);
    // system 仍是第一条
    expect(messages[0].role).toBe("system");
  });

  it("模式技能面白名单之外的斜杠技能不注入（硬门控）", async () => {
    const { messages } = await boot({
      prompt: "/greet 向用户问好",
      modeSkills: { enabled: ["other"] },
    });
    expect(messages.some((m) => String(m.content).includes("调用了技能"))).toBe(false);
    // 提示词明示限制，避免模型绕过目录去读技能文件
    expect(String(messages[0].content)).toContain("未开放任何可加载的技能");
  });

  it("未知技能 /name → 原样透传，不注入", async () => {
    const { messages } = await boot({ prompt: "/nope 做点什么" });
    expect(messages.some((m) => String(m.content).includes("调用了技能"))).toBe(false);
  });

  it("斜杠不在开头（正文提及）→ 不注入", async () => {
    const { messages } = await boot({ prompt: "帮我看看 /greet 是什么" });
    expect(messages.some((m) => String(m.content).includes("调用了技能"))).toBe(false);
  });

  it("评审 N5：连续多个前导技能令牌 → 按序全部注入，未知令牌停止链", async () => {
    const root = await tmpDir();
    const skillsDir = path.join(root, ".vuagent", "skills");
    await fs.mkdir(skillsDir, { recursive: true });
    await fs.writeFile(path.join(skillsDir, "greet.md"), "---\ndescription: 问候\n---\n问候正文\n", "utf-8");
    await fs.writeFile(path.join(skillsDir, "deploy.md"), "---\ndescription: 部署\n---\n部署正文\n", "utf-8");

    const registry = new SkillRegistry();
    const driver = new MemoryStorageDriver();
    const workspaceRepo = new WorkspaceRepository(driver);
    const sessionRepo = new SessionRepository(driver);
    const settingsRepo = new SettingsRepository(driver);
    const ws = await workspaceRepo.create({ name: "w", rootPath: root, permission: "read-write" });
    const session = await sessionRepo.create({ workspaceId: ws.id, permission: "auto" });
    await settingsRepo.createProfile({
      id: "test-model",
      name: "Test Model",
      provider: "openai",
      model: "test-mock-model",
      isDefault: true,
    });
    const mock = new RecordingMockDriver();
    mock.setScript({ steps: [[{ type: "text", text: "收到" }]] });
    const loop = new AgentLoop({
      workspaceRepo,
      sessionRepo,
      settingsRepo,
      toolConfigRepo: new ToolConfigRepository(driver),
      toolRegistry: new ToolRegistry(),
      actionHub: new ActionHub(),
      modelDriver: mock,
      skillRegistry: registry,
    });
    for await (const _evt of loop.runTurn({
      workspaceId: ws.id,
      sessionId: session.id,
      prompt: "/greet /deploy 双技能任务",
      permission: "auto",
    })) {
      void _evt;
    }

    const contents = ((mock.lastRequest?.messages ?? []) as ChatMessage[])
      .map((m) => (typeof m.content === "string" ? m.content : ""))
      .filter((t) => t.startsWith(SLASH_SKILL_INJECTION_PREFIX));
    expect(contents).toHaveLength(2);
    expect(contents[0]).toContain("/greet");
    expect(contents[0]).toContain("问候正文");
    expect(contents[1]).toContain("/deploy");
    expect(contents[1]).toContain("部署正文");
    // 本轮提问仍为原文（含令牌），位于最后
    const last = (mock.lastRequest?.messages ?? []) as ChatMessage[];
    expect(String(last[last.length - 1].content)).toBe("/greet /deploy 双技能任务");
  });

  it("运行时禁用的技能 → 不注入（get 返回 undefined）", async () => {
    const { messages } = await boot({ prompt: "/greet 你好", disableGreet: true });
    expect(messages.some((m) => String(m.content).includes("调用了技能"))).toBe(false);
  });

  it("评审 R2 回归：slash 轮之后的下一轮，快照回放顺序不乱（注入透传 + 轮次锚定不受扰）", async () => {
    const { run } = await bootMultiTurn();
    await run("/greet 第一轮任务"); // turn A：slash 注入
    const turnB = await run("第二轮普通提问"); // turn B：单快照回放

    const texts = turnB.map((m) =>
      m.role === "system" ? "<sys>" : typeof m.content === "string" ? m.content : "<parts>"
    );
    const injIdx = texts.findIndex((t) => t.startsWith(SLASH_SKILL_INJECTION_PREFIX));
    const pAIdx = texts.indexOf("/greet 第一轮任务");
    const aAIdx = texts.findIndex((t) => t === "A 完成");
    const pBIdx = texts.indexOf("第二轮普通提问");

    // 注入消息按快照原序透传且只出现一次
    expect(turnB.filter((m) => String(m.content).startsWith(SLASH_SKILL_INJECTION_PREFIX))).toHaveLength(1);
    // 全局顺序：system < 注入 < 轮A提问 < 轮A回复 < 轮B提问（不因兜底错位）
    expect(injIdx).toBeGreaterThan(0);
    expect(injIdx).toBeLessThan(pAIdx);
    expect(pAIdx).toBeLessThan(aAIdx);
    expect(aAIdx).toBeLessThan(pBIdx);
    expect(pBIdx).toBe(turnB.length - 1);
    // 轮 B 提问不被兜底提前：A 轮回复之后恰好一条 B 提问
    expect(turnB.filter((m) => m.content === "第二轮普通提问")).toHaveLength(1);
  });
});
