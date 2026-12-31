import { describe, it, expect, afterEach } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {
  buildSystemPrompt,
  buildSystemPromptBlocks,
  buildEnvironmentBlock,
  buildPermissionBlock,
  buildDisciplineBlock,
  buildToolGuidanceBlock,
  buildMcpServersBlock,
  PromptSectionRegistry,
  buildSkillCatalogBlock,
  buildContextManagementBlock,
  buildRuntimeContextSnapshot,
  collectRuntimeEnv,
  type RuntimeEnvInfo,
} from "../src/core/system-prompt.js";
import { resolveEffectivePermissionMode } from "../src/core/permissions.js";
import { MemoryStorageDriver } from "../src/storage/drivers/memory.driver.js";
import { WorkspaceRepository } from "../src/storage/repositories/workspace.repository.js";
import { SessionRepository } from "../src/storage/repositories/session.repository.js";
import { SettingsRepository } from "../src/storage/repositories/settings.repository.js";
import { ToolRegistry } from "../src/core/tool-registry.js";
import { ActionHub } from "../src/core/action-hub.js";
import { AgentLoop } from "../src/core/agent-loop.js";
import { ToolConfigRepository } from "../src/storage/repositories/tool-config.repository.js";
import { HarnessConfigRepository } from "../src/storage/repositories/harness-config.repository.js";
import { ConfigResolver } from "../src/core/config-resolver.js";
import { MockDriver } from "./helpers/mock-driver.js";
import type { ModelDriverRequest } from "../src/adapters/model-driver.js";
import type { WorkspaceEntity } from "../src/storage/interfaces.js";
import type { HarnessStreamEvent } from "../src/core/types.js";

/**
 * TASK-014 系统提示词三层机制回归：
 * ① 运行时环境披露（平台/OS/shell/cwd/git/当前日期——不靠模型猜）
 * ② 权限与审批模式声明（与 permissions.ts 仲裁逻辑同源）
 * ③ 操作纪律（失败重试上限/不虚构执行结果/非交互优先/先搜再读再改）
 * 工具执行契约在 schema 层的回归见 bash-tool.test.ts
 */

const tmpDirs: string[] = [];

afterEach(async () => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

function fakeWorkspace(overrides: Partial<WorkspaceEntity> = {}): WorkspaceEntity {
  return {
    id: "ws-1",
    name: "Demo Workspace",
    rootPath: "/tmp/demo",
    permission: "read-write",
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  };
}

function fakeEnv(overrides: Partial<RuntimeEnvInfo> = {}): RuntimeEnvInfo {
  return {
    platform: "darwin",
    osRelease: "24.1.0",
    arch: "arm64",
    shell: "/bin/zsh",
    nodeVersion: "v22.11.0",
    homeDir: "/Users/demo",
    timezone: "Asia/Shanghai",
    now: new Date("2026-11-18T11:56:42+08:00"),
    isGitRepo: true,
    ...overrides,
  };
}

describe("resolveEffectivePermissionMode：请求级∩会话级取更严者", () => {
  it("未声明时默认 review", () => {
    expect(resolveEffectivePermissionMode(undefined, undefined)).toBe("review");
  });

  it("仅请求级生效（会话未声明不参与交集）", () => {
    expect(resolveEffectivePermissionMode("auto", undefined)).toBe("auto");
    expect(resolveEffectivePermissionMode("read-only", undefined)).toBe("read-only");
    expect(resolveEffectivePermissionMode("auto", "  ")).toBe("auto");
  });

  it("req 未声明 = 继承会话档位（2026-12-25 语义修正）", () => {
    // session.permission 是用户经创建/改档 UI 显式存储的信任基线（宽松杠杆在人手）——
    // 内核缺省地板不得压回用户决定（旧语义 req 缺省=review 导致会话改档 auto 死键：
    // auto-turn 等不透传 permission 的发起路径永远 review）。request 显式声明时仍只能收紧。
    expect(resolveEffectivePermissionMode(undefined, "auto")).toBe("auto");
    expect(resolveEffectivePermissionMode(undefined, "read-only")).toBe("read-only");
    // 会话未存储档位（undefined/空白）→ 保留 fail-closed 默认 review
    expect(resolveEffectivePermissionMode(undefined, undefined)).toBe("review");
    expect(resolveEffectivePermissionMode(undefined, "  ")).toBe("review");
  });

  it("交集取更严者（v2 求交语义：read-only > review > auto）", () => {
    // 主 agent 轮次档位：req 与 session 求交（更严者生效）；
    // 特使侧：请求声明 envelope 档、子会话无 session 档 → 单边声明以请求为准，天然独立于父会话档。
    expect(resolveEffectivePermissionMode("auto", "read-only")).toBe("read-only");
    expect(resolveEffectivePermissionMode("read-only", "auto")).toBe("read-only");
    expect(resolveEffectivePermissionMode("review", "auto")).toBe("review");
    expect(resolveEffectivePermissionMode("auto", "review")).toBe("review");
  });

  it("readonly 别名与未识别值安全降级", () => {
    expect(resolveEffectivePermissionMode("readonly", undefined)).toBe("read-only");
    expect(resolveEffectivePermissionMode("bogus", undefined)).toBe("review");
  });
});

describe("① 运行时环境披露块", () => {
  it("包含平台/架构/shell/Node/HOME/工作区/git/当前时间", () => {
    const block = buildEnvironmentBlock(fakeWorkspace(), fakeEnv());
    expect(block).toContain("darwin (macOS 24.1.0)");
    expect(block).toContain("arm64");
    expect(block).toContain("/bin/zsh");
    expect(block).toContain("v22.11.0");
    expect(block).toContain("/Users/demo");
    expect(block).toContain("Demo Workspace");
    expect(block).toContain("/tmp/demo");
    expect(block).toContain("Git 仓库: 是");
    expect(block).toContain("Asia/Shanghai");
    expect(block).toContain("2026-11-18");
  });

  it("cwd 显式披露：命令执行目录 = 工作区根，教模型不要手动 cd", () => {
    // 背景：环境块缺 cwd 行时模型回落「先 cd 绝对路径」的防御习惯——
    // 每次调用都是新 shell，cd 无法省略，白耗每条命令的前缀
    const block = buildEnvironmentBlock(fakeWorkspace(), fakeEnv());
    expect(block).toContain("- 命令执行目录: /tmp/demo");
    expect(block).toContain("bash_run 在此目录启动命令");
    expect(block).toContain("无需在命令前手动 cd");
  });

  it("bash_run 被裁（bashRunVisible:false）时 cwd 行保留但不出现工具名", () => {
    const block = buildEnvironmentBlock(fakeWorkspace(), fakeEnv(), { bashRunVisible: false });
    expect(block).toContain("- 命令执行目录: /tmp/demo（相对路径以此为准）");
    expect(block).not.toContain("bash_run");
    expect(block).not.toContain("bash_run 工具经");
  });

  it("时间按传入时区换算，不随进程时区漂移（CI 曾因此把 golden 钉红）", () => {
    // 同一时刻（2026-11-18T03:56:42Z）在 Asia/Shanghai 恒为 11:56:42：
    // 断言与进程 TZ 无关，CI（UTC）与本机（+08）必须给同一串
    const block = buildEnvironmentBlock(
      fakeWorkspace(),
      fakeEnv({ now: new Date("2026-11-18T03:56:42Z"), timezone: "Asia/Shanghai" })
    );
    expect(block).toContain("2026-11-18 11:56:42 (Asia/Shanghai, UTC+8)");
  });

  it("非法时区名回退本地时间，不抛错打断一轮对话", () => {
    expect(() =>
      buildEnvironmentBlock(fakeWorkspace(), fakeEnv({ timezone: "Not/AZone" }))
    ).not.toThrow();
  });

  it("非 git 工作区如实声明", () => {
    const block = buildEnvironmentBlock(fakeWorkspace(), fakeEnv({ isGitRepo: false }));
    expect(block).toContain("Git 仓库: 否");
  });

  it("collectRuntimeEnv 实测采集：git 探测与平台字段", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "vuagent-env-"));
    tmpDirs.push(dir);

    expect(collectRuntimeEnv(dir).isGitRepo).toBe(false);
    await fs.mkdir(path.join(dir, ".git"));
    expect(collectRuntimeEnv(dir).isGitRepo).toBe(true);

    const env = collectRuntimeEnv(dir);
    expect(env.platform).toBe(process.platform);
    expect(env.arch).toBe(process.arch);
    expect(env.nodeVersion).toBe(process.version);
    expect(env.timezone.length).toBeGreaterThan(0);
  });
});

describe("② 权限与审批模式声明块", () => {
  it("review 模式声明挂起审批语义", () => {
    const block = buildPermissionBlock(fakeWorkspace(), "review");
    expect(block).toContain("review");
    expect(block).toContain("挂起");
    expect(block).toContain("read-write");
  });

  it("read-only 模式声明写工具拦截", () => {
    const block = buildPermissionBlock(fakeWorkspace(), "read-only");
    expect(block).toContain("read-only");
    expect(block).toContain("拦截");
  });

  it("auto 模式声明免审批", () => {
    const block = buildPermissionBlock(fakeWorkspace(), "auto");
    expect(block).toContain("auto");
    expect(block).toContain("不经过人工审批");
  });

  it("read-only 工作区声明硬闸门（含 auto 也拦）", () => {
    const block = buildPermissionBlock(fakeWorkspace({ permission: "read-only" }), "auto");
    expect(block).toContain("硬闸门");
  });
});

describe("③ 操作纪律块", () => {
  it("包含失败重试上限/不虚构/非交互优先/先搜再读再改", () => {
    const block = buildDisciplineBlock();
    expect(block).toContain("2~3 次");
    expect(block).toContain("停止重试");
    expect(block).toContain("绝不谎称执行过命令");
    expect(block).toContain("非交互式");
    expect(block).toContain("先搜索定位");
    expect(block).toContain("非零退出码不代表工具故障");
  });

  it("支持 concise 精简版操作纪律（对齐 Pi 理念）", () => {
    const block = buildDisciplineBlock("concise");
    expect(block).toContain("非交互式命令");
    expect(block).toContain("忠于真实执行结果");
    // 不包含长篇说教
    expect(block).not.toContain("先搜再读再改");
  });
});

describe("buildSystemPrompt 完整组装", () => {
  it("默认拆分模式：静态串含环境与纪律，权限与时间移入动态快照；自定义指令置后", () => {
    const prompt = buildSystemPrompt({
      workspace: fakeWorkspace({ systemInstruction: "优先使用 pnpm" }),
      effectiveMode: "review",
      sessionSystemContext: "当前在做 TASK-014",
      env: fakeEnv(),
    });

    expect(prompt).toContain("高级智能体助手");
    expect(prompt).toContain("## 运行环境");
    expect(prompt).not.toContain("当前时间");
    expect(prompt).not.toContain("## 权限与审批模式");
    expect(prompt).toContain("## 操作纪律");
    expect(prompt).toContain("## 工作区自定义指令\n优先使用 pnpm");
    expect(prompt).toContain("## 会话上下文\n当前在做 TASK-014");

    // 自定义指令在内置块之后（用户显式配置优先级最高）
    expect(prompt.indexOf("## 工作区自定义指令")).toBeGreaterThan(
      prompt.indexOf("## 操作纪律")
    );
  });

  it("includeRuntimeContext=false 回退旧内联形态：环境块含时间戳，权限块内联", () => {
    const prompt = buildSystemPrompt({
      workspace: fakeWorkspace(),
      effectiveMode: "review",
      env: fakeEnv(),
      promptConfig: { includeRuntimeContext: false },
    });
    expect(prompt).toContain("当前时间: 2026-11-18 11:56:42 (Asia/Shanghai, UTC+8)");
    expect(prompt).toContain("## 权限与审批模式");
    expect(prompt).toContain("本轮生效模式: review");
  });

  it("无自定义指令时不出现对应小节", () => {
    const prompt = buildSystemPrompt({
      workspace: fakeWorkspace(),
      effectiveMode: "auto",
      env: fakeEnv(),
    });
    expect(prompt).not.toContain("## 工作区自定义指令");
    expect(prompt).not.toContain("## 会话上下文");
  });
});

describe("系统提示块化（上下文审视面数据源）", () => {
  const richOpts = {
    workspace: fakeWorkspace({ systemInstruction: "优先使用 pnpm" }),
    effectiveMode: "review" as const,
    sessionSystemContext: "当前在做上下文审视面",
    env: fakeEnv(),
    promptConfig: {
      customInstructions: "回答用中文",
      finishTaskEnforced: true,
      contextManagementMode: "hybrid" as const,
    },
    skillCatalog: [{ name: "demo", description: "演示技能" } as never],
    references: [{ alias: "docs", path: "/tmp/docs", description: "文档目录" } as never],
    deferredTools: [{ name: "web_search", description: "联网搜索" }],
  };

  it("块顺序与来源固定（审视面按此分组着色）", () => {
    const blocks = buildSystemPromptBlocks(richOpts);
    expect(blocks.map((b) => b.id)).toEqual([
      "identity",
      "environment",
      "permission",
      "discipline",
      "tool-guidance",
      "ui-interaction",
      "skills",
      "deferred-tools",
      "references",
      "mcp-servers",
      "memory-digest",
      "finish-task",
      "context-management",
      "project-instructions",
      "workspace-instruction",
      "session-context",
      "custom-instructions",
    ]);
    const sourceOf = (id: string) => blocks.find((b) => b.id === id)?.source;
    expect(sourceOf("identity")).toBe("builtin");
    expect(sourceOf("workspace-instruction")).toBe("workspace");
    expect(sourceOf("session-context")).toBe("session");
    expect(sourceOf("custom-instructions")).toBe("user");
    // 每块必有面向用户的行标题（审视面直接渲染，不允许无名块）
    expect(blocks.every((b) => b.label.trim().length > 0)).toBe(true);
  });

  it("注入块 text 非空，未注入块给出可解释原因（config-off / empty）", () => {
    const blocks = buildSystemPromptBlocks({
      workspace: fakeWorkspace(),
      effectiveMode: "auto",
      env: fakeEnv(),
      promptConfig: { includeEnvironmentBlock: false },
    });
    const byId = (id: string) => blocks.find((b) => b.id === id)!;

    expect(byId("identity").text).toContain("高级智能体助手");
    expect(byId("identity").omittedReason).toBeUndefined();

    // 配置显式关闭
    expect(byId("environment").text).toBe("");
    expect(byId("environment").omittedReason).toBe("config-off");

    // 依赖项为空（无技能/无参考源/无延迟工具目录/未开完成协议）
    for (const id of ["skills", "references", "deferred-tools", "finish-task", "context-management"]) {
      expect(byId(id).text).toBe("");
      expect(byId(id).omittedReason).toBe("empty");
    }
  });

  it("块化 join 不产生空段（关闭的块不进提示词）", () => {
    const prompt = buildSystemPrompt({
      workspace: fakeWorkspace(),
      effectiveMode: "auto",
      env: fakeEnv(),
      promptConfig: { includeEnvironmentBlock: false, includePermissionBlock: false },
    });
    expect(prompt).not.toContain("\n\n\n");
    expect(prompt.startsWith("你是一个基于标准 Harness")).toBe(true);
    expect(prompt).not.toContain("## 运行环境");
    expect(prompt).not.toContain("## 权限与审批模式");
    // 相邻注入块之间恰好一个空行
    expect(prompt).toContain("## 操作纪律\n");
  });

  it("静态系统提示词 golden（不含秒级时间戳与权限模式，跨轮字节稳定）", () => {
    expect(buildSystemPrompt(richOpts)).toMatchSnapshot();
  });

  it("静态 system 前缀跨时间/跨权限模式逐字节不变（Prompt Cache 契约，TASK-142）", () => {
    const base = { workspace: fakeWorkspace() };
    const t1 = buildSystemPrompt({ ...base, effectiveMode: "auto", env: fakeEnv({ now: new Date("2026-12-17T10:00:00Z") }) });
    const t2 = buildSystemPrompt({ ...base, effectiveMode: "read-only", env: fakeEnv({ now: new Date("2026-12-17T10:05:00Z") }) });
    expect(t1).toBe(t2);

    // 动态快照则如实反映差异
    const s1 = buildRuntimeContextSnapshot({ workspace: fakeWorkspace(), effectiveMode: "auto", env: fakeEnv({ now: new Date("2026-12-17T10:00:00Z") }) });
    const s2 = buildRuntimeContextSnapshot({ workspace: fakeWorkspace(), effectiveMode: "read-only", env: fakeEnv({ now: new Date("2026-12-17T10:05:00Z") }) });
    expect(s1).not.toBe(s2);
  });
});

describe("AgentLoop 端到端：系统提示词注入与模式声明同源", () => {
  /** 记录模型请求的 MockDriver（isMock 分支会用注入的 driver 实例） */
  class RecordingMockDriver extends MockDriver {
    lastRequest?: ModelDriverRequest;
    override async *generateStream(req: ModelDriverRequest) {
      this.lastRequest = req;
      yield* super.generateStream(req);
    }
  }

  async function runAndCaptureSystemPrompt(permission?: "auto" | "review" | "read-only") {
    const driver = new MemoryStorageDriver();
    const workspaceRepo = new WorkspaceRepository(driver);
    const sessionRepo = new SessionRepository(driver);
    const settingsRepo = new SettingsRepository(driver);
    const toolRegistry = new ToolRegistry();
    const actionHub = new ActionHub();
    const mockDriver = new RecordingMockDriver();

    const ws = await workspaceRepo.create({
      name: "Prompt Workspace",
      rootPath: "/tmp",
      permission: "read-write",
    });
    const session = await sessionRepo.create({
      workspaceId: ws.id,
      title: "Prompt Session",
    });
    await settingsRepo.createProfile({
      id: "test-model",
      name: "Test Model",
      provider: "openai",
      model: "test-mock-model",
      isDefault: true,
    });

    mockDriver.setScript({ steps: [[{ type: "text", text: "收到" }]] });

    const loop = new AgentLoop({
      workspaceRepo,
      sessionRepo,
      settingsRepo,
      toolConfigRepo: new ToolConfigRepository(driver),
      toolRegistry,
      actionHub,
      modelDriver: mockDriver,
    });

    const events: HarnessStreamEvent[] = [];
    for await (const evt of loop.runTurn({
      workspaceId: ws.id,
      sessionId: session.id,
      prompt: "hi",
      permission,
    })) {
      events.push(evt);
    }

    const systemMsg = mockDriver.lastRequest?.messages?.[0];
    const runtimeMsg = mockDriver.lastRequest?.messages?.[1];
    return { systemMsg, runtimeMsg, events };
  }

  it("静态 system 含环境与纪律，独立 system 快照承载权限声明与当前时间", async () => {
    const { systemMsg, runtimeMsg } = await runAndCaptureSystemPrompt();
    expect(systemMsg?.role).toBe("system");
    const content = String(systemMsg?.content ?? "");
    expect(content).toContain("## 运行环境");
    expect(content).toContain("Prompt Workspace");
    expect(content).toContain("## 操作纪律");
    expect(content).not.toContain("本轮生效模式");

    expect(runtimeMsg?.role).toBe("system");
    const snapshot = String(runtimeMsg?.content ?? "");
    expect(snapshot).toContain("## 当前运行时状态");
    expect(snapshot).toContain("本轮生效模式: review");
    expect(snapshot).toContain("Bash 沙箱: direct");
  });

  it("声明的模式与请求级权限一致（auto）", async () => {
    const { runtimeMsg } = await runAndCaptureSystemPrompt("auto");
    expect(String(runtimeMsg?.content ?? "")).toContain("本轮生效模式: auto");
  });

  it("声明的模式与请求级权限一致（read-only）", async () => {
    const { runtimeMsg } = await runAndCaptureSystemPrompt("read-only");
    expect(String(runtimeMsg?.content ?? "")).toContain("本轮生效模式: read-only");
  });
});

describe("提示词层可配置（TASK-027：prompt 命名空间接线）", () => {
  it("customInstructions 作为「用户自定义指令」块追加在所有内置块之后", () => {
    const prompt = buildSystemPrompt({
      workspace: fakeWorkspace({ systemInstruction: "优先使用 pnpm" }),
      effectiveMode: "review",
      sessionSystemContext: "当前在做 TASK-027",
      env: fakeEnv(),
      promptConfig: { customInstructions: "始终用中文回答，先给结论" },
    });

    expect(prompt).toContain("## 用户自定义指令\n始终用中文回答，先给结论");
    // 位置：在内置块与工作区/会话指令之后（只能追加，不能覆盖内置块）
    expect(prompt.indexOf("## 用户自定义指令")).toBeGreaterThan(
      prompt.indexOf("## 操作纪律")
    );
    expect(prompt.indexOf("## 用户自定义指令")).toBeGreaterThan(
      prompt.indexOf("## 会话上下文")
    );
  });

  it("customInstructions 为空/纯空白 → 不追加该块", () => {
    const prompt = buildSystemPrompt({
      workspace: fakeWorkspace(),
      effectiveMode: "auto",
      env: fakeEnv(),
      promptConfig: { customInstructions: "   " },
    });
    expect(prompt).not.toContain("## 用户自定义指令");
  });

  it("块开关关闭后对应块不出现（环境块/权限块），操作纪律块保留", () => {
    const prompt = buildSystemPrompt({
      workspace: fakeWorkspace(),
      effectiveMode: "review",
      env: fakeEnv(),
      promptConfig: { includeEnvironmentBlock: false, includePermissionBlock: false },
    });
    expect(prompt).not.toContain("## 运行环境");
    expect(prompt).not.toContain("## 权限与审批模式");
    expect(prompt).toContain("## 操作纪律");
    expect(prompt).toContain("高级智能体助手");
  });

  it("默认配置与历史硬编码行为严格等价（不传 promptConfig === 全默认 promptConfig）", () => {
    const base = {
      workspace: fakeWorkspace({ systemInstruction: "优先使用 pnpm" }),
      effectiveMode: "review" as const,
      sessionSystemContext: "ctx",
      env: fakeEnv(),
    };
    const legacy = buildSystemPrompt(base);
    const withDefaults = buildSystemPrompt({
      ...base,
      promptConfig: {
        customInstructions: "",
        includeEnvironmentBlock: true,
        includePermissionBlock: true,
      },
    });
    expect(withDefaults).toBe(legacy);
  });

  it("超长自定义指令经配置中心写路径截断到 4000 字符", async () => {
    const { createHarnessServer } = await import("../src/server.js");
    const { app } = createHarnessServer({ dbPath: ":memory:" });
    const res = await app.request("/api/config/prompt", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ customInstructions: "x".repeat(5_000) }),
    });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.values.customInstructions).toHaveLength(4_000);
  });

  describe("AgentLoop 端到端：prompt 命名空间经 resolver 生效", () => {
    class RecordingMockDriver2 extends MockDriver {
      lastRequest?: ModelDriverRequest;
      override async *generateStream(req: ModelDriverRequest) {
        this.lastRequest = req;
        yield* super.generateStream(req);
      }
    }

    async function runWithPromptConfig(promptPatch?: Record<string, unknown>) {
      const driver = new MemoryStorageDriver();
      const workspaceRepo = new WorkspaceRepository(driver);
      const sessionRepo = new SessionRepository(driver);
      const settingsRepo = new SettingsRepository(driver);
      const harnessConfigRepo = new HarnessConfigRepository(driver);
      const configResolver = new ConfigResolver(harnessConfigRepo);
      const toolRegistry = new ToolRegistry();
      const actionHub = new ActionHub();
      const mockDriver = new RecordingMockDriver2();

      const ws = await workspaceRepo.create({
        name: "Prompt Cfg Workspace",
        rootPath: "/tmp",
        permission: "read-write",
      });
      const session = await sessionRepo.create({
        workspaceId: ws.id,
        title: "t",
      });
      await settingsRepo.createProfile({
        id: "test-model",
        name: "Test Model",
        provider: "openai",
        model: "test-mock-model",
        isDefault: true,
      });
      if (promptPatch) await harnessConfigRepo.patchNamespace("prompt", promptPatch);

      mockDriver.setScript({ steps: [[{ type: "text", text: "收到" }]] });

      const loop = new AgentLoop({
        workspaceRepo,
        sessionRepo,
        settingsRepo,
        toolConfigRepo: new ToolConfigRepository(driver),
        configResolver,
        toolRegistry,
        actionHub,
        modelDriver: mockDriver,
      });

      for await (const _evt of loop.runTurn({
        workspaceId: ws.id,
        sessionId: session.id,
        prompt: "hi",
        permission: "auto",
      })) {
        // 排空事件流
      }
      return String(mockDriver.lastRequest?.messages?.[0]?.content ?? "");
    }

    it("resolver 在场但无配置记录 → 静态环境与纪律 + 动态权限快照", async () => {
      const content = await runWithPromptConfig();
      expect(content).toContain("## 运行环境");
      expect(content).not.toContain("## 权限与审批模式");
      expect(content).toContain("## 操作纪律");
      expect(content).not.toContain("## 用户自定义指令");
    });

    it("配置 customInstructions → system 消息末尾出现该块", async () => {
      const content = await runWithPromptConfig({
        customInstructions: "全局规则：所有回复先列行动清单",
      });
      expect(content).toContain("## 用户自定义指令\n全局规则：所有回复先列行动清单");
      expect(content.indexOf("## 用户自定义指令")).toBeGreaterThan(
        content.indexOf("## 操作纪律")
      );
    });

    it("配置关闭环境块/权限块 → system 消息不含对应块", async () => {
      const content = await runWithPromptConfig({
        includeEnvironmentBlock: false,
        includePermissionBlock: false,
      });
      expect(content).not.toContain("## 运行环境");
      expect(content).not.toContain("## 权限与审批模式");
      expect(content).toContain("## 操作纪律");
    });
  });
});

describe("工具使用引导块（TASK-140：按可见性裁剪 + 跨工具引用门控）", () => {
  const ALL = ["fs_read", "fs_write", "fs_edit", "glob", "grep", "bash_run"];

  it("缺省（未传 visibleToolNames）视为全量可见，包含六类工具引导", () => {
    const block = buildToolGuidanceBlock();
    expect(block).toContain("## 工具使用引导");
    for (const name of ALL) expect(block).toContain(`\`${name}\``);
    expect(block).toContain("cat、sed、head、tail");
    expect(block).toContain("shell find");
    expect(block).toContain("shell grep 或 rg");
    expect(block).toContain("exitCode");
  });

  it("全部目标工具被裁（空数组）→ 返回空串，块化组装按 empty 省略", () => {
    expect(buildToolGuidanceBlock([])).toBe("");
    const blocks = buildSystemPromptBlocks({
      workspace: fakeWorkspace(),
      effectiveMode: "auto",
      env: fakeEnv(),
      visibleToolNames: ["ui_form"],
    });
    const block = blocks.find((b) => b.id === "tool-guidance")!;
    expect(block.text).toBe("");
    expect(block.omittedReason).toBe("empty");
  });

  it("部分裁剪：只保留可见工具行，不出现被裁工具名", () => {
    const block = buildToolGuidanceBlock(["fs_read", "grep", "bash_run"]);
    expect(block).toContain("`fs_read`");
    expect(block).toContain("`grep`");
    expect(block).toContain("`bash_run`");
    expect(block).not.toContain("`glob`");
    expect(block).not.toContain("`fs_edit`");
    expect(block).not.toContain("`fs_write`");
    expect(block).not.toContain("shell find");
  });

  it("跨工具引用双向门控：grep→fs_read、fs_edit→fs_read、fs_write→fs_edit/fs_read", () => {
    // grep 单独可见：不提 fs_read
    const grepOnly = buildToolGuidanceBlock(["grep"]);
    expect(grepOnly).toContain("`grep`");
    expect(grepOnly).not.toContain("fs_read");

    // fs_write + fs_edit（无 fs_read）：write 推荐 edit，edit 不点名 fs_read
    const writeEdit = buildToolGuidanceBlock(["fs_write", "fs_edit"]);
    expect(writeEdit).toContain("局部修改优先用 `fs_edit`");
    expect(writeEdit).not.toContain("fs_read");

    // fs_write 单独可见：两个引用都不出现
    const writeOnly = buildToolGuidanceBlock(["fs_write"]);
    expect(writeOnly).not.toContain("fs_read");
    expect(writeOnly).not.toContain("fs_edit");
  });

  it("外部知识源块按真实可见性列检索工具（TASK-140 文案同步）", () => {
    const blocks = buildSystemPromptBlocks({
      workspace: fakeWorkspace(),
      effectiveMode: "auto",
      env: fakeEnv(),
      references: [{ alias: "docs", path: "/tmp/docs", description: "文档目录" }],
      visibleToolNames: ["fs_read", "glob"],
    });
    const ref = blocks.find((b) => b.id === "references")!;
    expect(ref.text).toContain("优先用 glob/fs_read 检索");
    expect(ref.text).not.toContain("bash_run");
  });
});

describe("buildRuntimeContextSnapshot：沙箱策略对模型透明（TASK-142）", () => {
  it("seatbelt + allowlist：声明沙箱档位、网络白名单与 fail-closed 勿绕过约束", () => {
    const snapshot = buildRuntimeContextSnapshot({
      workspace: fakeWorkspace(),
      effectiveMode: "auto",
      env: fakeEnv(),
      sandboxProvider: "seatbelt",
      sandboxNetworkProfile: "allowlist",
    });
    expect(snapshot).toContain("Bash 沙箱: seatbelt");
    expect(snapshot).toContain("allowlist 白名单");
    expect(snapshot).toContain("fail-closed");
    expect(snapshot).toContain("不会降级为宿主机直跑");
    expect(snapshot).toContain("不要换路径或换 shell 写法绕过");
  });

  it("includePermissionBlock=false：动态快照同样不披露权限模式", () => {
    const snapshot = buildRuntimeContextSnapshot({
      workspace: fakeWorkspace(),
      effectiveMode: "auto",
      env: fakeEnv(),
      includePermissionBlock: false,
    });
    expect(snapshot).toContain("## 当前运行时状态");
    expect(snapshot).not.toContain("本轮生效模式");
    expect(snapshot).not.toContain("工作区权限");
  });

  it("direct 模式：如实声明未开系统沙箱，不附带沙箱拒绝约束", () => {
    const snapshot = buildRuntimeContextSnapshot({
      workspace: fakeWorkspace(),
      effectiveMode: "review",
      env: fakeEnv(),
    });
    expect(snapshot).toContain("Bash 沙箱: direct");
    expect(snapshot).not.toContain("fail-closed");
  });
});

describe("PromptSectionRegistry（TASK-144：轻量提示词块注册表）", () => {
  const opts = { workspace: fakeWorkspace(), effectiveMode: "auto" as const };

  it("按 order 升序组装，同 order 保持注册先后；重复 id 与非有限 order 抛错", () => {
    const registry = new PromptSectionRegistry()
      .register({ id: "discipline", label: "后", source: "builtin", order: 20, render: () => ({ text: "B" }) })
      .register({ id: "identity", label: "先", source: "builtin", order: 10, render: () => ({ text: "A" }) })
      .register({ id: "skills", label: "同序1", source: "builtin", order: 20, render: () => ({ text: "C" }) });
    expect(registry.buildBlocks(opts).map((b) => b.id)).toEqual(["identity", "discipline", "skills"]);
    expect(() =>
      registry.register({ id: "identity", label: "dup", source: "builtin", order: 1, render: () => ({ text: "x" }) })
    ).toThrow(/Duplicate prompt section id/);
    expect(() =>
      registry.register({ id: "references", label: "nan", source: "builtin", order: Number.NaN, render: () => ({ text: "x" }) })
    ).toThrow(/finite number/);
  });

  it("空文本块缺省补 omittedReason=empty，供审视面解释未注入原因", () => {
    const registry = new PromptSectionRegistry().register({
      id: "references",
      label: "空块",
      source: "builtin",
      order: 10,
      render: () => ({ text: "" }),
    });
    expect(registry.buildBlocks(opts)[0]).toMatchObject({ text: "", omittedReason: "empty" });
  });
});

describe("buildSkillCatalogBlock：技能目录块（TASK-095）", () => {
  it("空目录返回空串（不注入）", () => {
    expect(buildSkillCatalogBlock([])).toBe("");
  });

  it("模式限制技能面：空目录也明示无可用技能，并禁止绕过目录读技能文件", () => {
    const block = buildSkillCatalogBlock([], true);
    expect(block).toContain("## 可用技能");
    expect(block).toContain("未开放任何可加载的技能");
    expect(block).toContain("不要尝试通过文件或命令工具读取技能目录");
  });

  it("模式限制技能面：非空目录追加「仅以上技能可用」提示", () => {
    const block = buildSkillCatalogBlock(
      [{ name: "demo", description: "演示技能" } as never],
      true
    );
    expect(block).toContain("demo");
    expect(block).toContain("仅以上技能可用");
  });

  it("有技能时注入 name+description 目录", () => {
    const block = buildSkillCatalogBlock([
      { name: "greet", description: "问候", source: "project" },
      { name: "deploy", description: "部署", source: "user" },
    ]);
    expect(block).toContain("## 可用技能");
    expect(block).toContain("- `greet`: 问候");
    expect(block).toContain("- `deploy`: 部署");
  });
});

describe("上下文自管教学块（TASK-104）", () => {
  it("hybrid/model 模式注入教学块（含工具名与水位准则），harness/未声明不注入", () => {
    const hybrid = buildSystemPrompt({
      workspace: fakeWorkspace(),
      effectiveMode: "review",
      env: fakeEnv(),
      promptConfig: { contextManagementMode: "hybrid" },
    });
    expect(hybrid).toContain("## 上下文自管");
    expect(hybrid).toContain("context_status");
    expect(hybrid).toContain("context_archive");
    expect(hybrid).toContain("remainingTokens");

    const model = buildSystemPrompt({
      workspace: fakeWorkspace(),
      effectiveMode: "review",
      env: fakeEnv(),
      promptConfig: { contextManagementMode: "model" },
    });
    expect(model).toContain("## 上下文自管");

    const harness = buildSystemPrompt({
      workspace: fakeWorkspace(),
      effectiveMode: "review",
      env: fakeEnv(),
      promptConfig: {},
    });
    expect(harness).not.toContain("## 上下文自管");
  });

  it("教学块保持精炼（<400 tokens 量级，约 1200 字符）", () => {
    const block = buildContextManagementBlock();
    expect(block.length).toBeLessThan(1200);
    expect(block).toContain("归档不等于丢失");
    expect(block).toContain("不强制");
  });
});

describe("MCP server 全貌块（buildMcpServersBlock / mcpBriefs）", () => {
  const briefs = [
    {
      name: "filesystem",
      version: "1.2.0",
      instructions: "这是文件系统 server：先用 list_directory 浏览，再用 read_file 读取。",
      tools: [
        { name: "mcp__filesystem__read_file", description: "读取文件" },
        { name: "mcp__filesystem__list_directory", description: "列出目录" },
      ],
    },
    {
      name: "no-instructions",
      tools: [{ name: "mcp__no-instructions__x", description: "x" }],
    },
  ];

  it("buildMcpServersBlock：仅 instructions 非空的 server 成节（名称+版本+原文+工具清单）", () => {
    const block = buildMcpServersBlock(briefs);
    expect(block).toContain("## MCP: filesystem (v1.2.0)");
    expect(block).toContain("先用 list_directory 浏览");
    expect(block).toContain("`mcp__filesystem__read_file` — 读取文件");
    // instructions 缺失的 server 不成节
    expect(block).not.toContain("no-instructions");
  });

  it("buildSystemPrompt：注入 mcpBriefs 时块出现在系统提示词；未传时不注入（golden 零扰动）", () => {
    const withBriefs = buildSystemPrompt({
      workspace: fakeWorkspace(),
      effectiveMode: "review",
      env: fakeEnv(),
      mcpBriefs: [briefs[0]!],
    });
    expect(withBriefs).toContain("## MCP: filesystem");
    expect(withBriefs).toContain("先用 list_directory 浏览");

    const without = buildSystemPrompt({
      workspace: fakeWorkspace(),
      effectiveMode: "review",
      env: fakeEnv(),
    });
    expect(without).not.toContain("## MCP:");
  });

  it("工具级开关不影响全貌注入：briefs 由宿主按 server 级状态构造（语义锚点）", () => {
    // 语义锚点测试：instructions 是 server 整体说明，与个别工具启停正交——
    // briefs 的构造方（mcp-host.serverBriefs）只按 server 连接/开关过滤，
    // 工具级开关在 tool-exposure 层生效。此处固定组装层对 briefs 的透传行为。
    const block = buildMcpServersBlock([briefs[0]!]);
    expect(block).toContain("mcp__filesystem__list_directory");
  });
});
