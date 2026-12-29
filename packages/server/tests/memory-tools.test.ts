/**
 * 工作区记忆 · 工具与注入链（TASK-179）：
 * ① memory.* 三工具执行契约（溯源/查重传播/脱敏拒写/recall 打码/topK 配置）；
 * ② secret 扫描高置信规则（写拒绝 / 读打码）；
 * ③ SessionMemoryDigestStore 会话期快照（缓存复用 / LRU / peek / invalidate）；
 * ④ memory-digest 提示块（注入位置 / 缺省零扰动）；
 * ⑤ agent-loop 端到端：use=true 注入摘要 + 会话内逐轮稳定（KV-cache 口径）、
 *    默认 use=false 不注入、generate=false 隐藏写入对。
 */
import { describe, it, expect } from "vitest";
import { MemoryStorageDriver } from "../src/storage/drivers/memory.driver.js";
import type { IStorageDriver } from "../src/storage/drivers/base.driver.js";
import { MemoryRepository } from "../src/storage/repositories/memory.repository.js";
import { HarnessConfigRepository } from "../src/storage/repositories/harness-config.repository.js";
import { WorkspaceRepository } from "../src/storage/repositories/workspace.repository.js";
import { SessionRepository } from "../src/storage/repositories/session.repository.js";
import { SettingsRepository } from "../src/storage/repositories/settings.repository.js";
import { ToolConfigRepository } from "../src/storage/repositories/tool-config.repository.js";
import { ConfigResolver } from "../src/core/config-resolver.js";
import { ToolRegistry } from "../src/core/tool-registry.js";
import { ActionHub } from "../src/core/action-hub.js";
import { AgentLoop } from "../src/core/agent-loop.js";
import { SessionMemoryDigestStore } from "../src/core/memory-digest.js";
import { scanSecretHit, redactSecrets } from "../src/core/memory-secret-scan.js";
import {
  buildMemoryDigestBlock,
  buildSystemPrompt,
  buildSystemPromptBlocks,
} from "../src/core/system-prompt.js";
import {
  createMemoryTools,
  createMemorySaveTool,
  createMemoryRecallTool,
  createMemoryForgetTool,
} from "../src/tools/system/memory-tools.js";
import { createContextStatusTool } from "../src/tools/system/context-tools.js";
import { MockDriver, type MockScript } from "./helpers/mock-driver.js";
import type { ModelDriverRequest } from "../src/adapters/model-driver.js";
import type { ToolExecutionContext } from "../src/core/types.js";
import type { WorkspaceEntity } from "../src/storage/interfaces.js";
import type { HarnessStreamEvent } from "../src/core/types.js";

const ROOT = "/tmp/mem-ws";

function makeCtx(over: Partial<ToolExecutionContext> = {}): ToolExecutionContext {
  return {
    toolCallId: "call-1",
    args: {},
    workspace: { rootPath: ROOT } as WorkspaceEntity,
    actionHub: new ActionHub(),
    abortSignal: new AbortController().signal,
    sessionId: "sess-ctx-1",
    ...over,
  } as ToolExecutionContext;
}

describe("memory.* 工具执行契约（TASK-179）", () => {
  it("memory_save：落库带 workspaceRoot+sourceSessionId 溯源；仓储查重错误原样向上传播", async () => {
    const repo = new MemoryRepository(new MemoryStorageDriver());
    const save = createMemorySaveTool({ memoryRepo: repo });
    const out = (await save.execute(
      makeCtx({ args: { title: "本机 rg 不可用需 grep 兜底", category: "环境" } })
    )) as { saved: boolean; id: string };

    expect(out.saved).toBe(true);
    const entity = await repo.get(out.id);
    expect(entity?.workspaceRoot).toBe(ROOT);
    expect(entity?.sourceSessionId).toBe("sess-ctx-1");

    // 查重拒绝（仓储错误信息透传，含 supersedeId 指引）
    await expect(
      save.execute(makeCtx({ args: { title: "本机 rg 不可用需 grep 兜底", category: "环境" } }))
    ).rejects.toThrow(/supersedeId/);
  });

  it("memory_save：疑似凭据拒绝写入（sk- Key / Bearer / 私钥块），错误信息只出示打码样例", async () => {
    const repo = new MemoryRepository(new MemoryStorageDriver());
    const save = createMemorySaveTool({ memoryRepo: repo });

    await expect(
      save.execute(
        makeCtx({ args: { title: "网关用 sk-abcdefghijklmnopqrstuvwx 测试", category: "环境" } })
      )
    ).rejects.toThrow(/sk-…\*{4}|拒绝保存/);

    await expect(
      save.execute(
        makeCtx({
          args: {
            title: "调用网关要带头",
            detail: "Authorization: Bearer abcdefghijklmnopqrstuv",
            category: "流程",
          },
        })
      )
    ).rejects.toThrow(/拒绝保存/);

    await expect(
      save.execute(
        makeCtx({
          args: { title: "私钥文件内容如下", detail: "-----BEGIN RSA PRIVATE KEY-----", category: "其他" },
        })
      )
    ).rejects.toThrow(/拒绝保存/);

    // 拒绝式：库里没有半条残留
    expect(await repo.listByWorkspace(ROOT)).toHaveLength(0);
  });

  it("memory_recall：返回 id/分类/标题/详情，detail 打码且受 topK 配置约束", async () => {
    const repo = new MemoryRepository(new MemoryStorageDriver());
    const first = await repo.save({ workspaceRoot: ROOT, title: "网关备注一：vitest 超时配置", detail: "密钥形如 sk-abcdefghijklmnopqrstuvwx 勿入库", category: "环境" });
    await repo.save({ workspaceRoot: ROOT, title: "网关备注二：vitest 重试策略", category: "环境" });
    await repo.touchMany(ROOT, [first.id], Date.now() + 60_000); // 置为最近使用，稳定 top-1

    const recall = createMemoryRecallTool({
      memoryRepo: repo,
      loadMemoryConfig: async () => ({ recallTopK: 1 }),
    });
    const out = (await recall.execute(makeCtx({ args: { query: "vitest" } }))) as {
      count: number;
      memories: Array<{ title: string; detail: string }>;
    };
    expect(out.count).toBe(1); // topK=1 生效
    expect(out.memories[0].detail).not.toContain("sk-abcdefghijklmnopqrstuvwx");
    expect(out.memories[0].detail).toContain("****");

    // 无配置回退默认 topK=5：两条全出
    const recall2 = createMemoryRecallTool({ memoryRepo: repo });
    const out2 = (await recall2.execute(makeCtx({ args: { query: "vitest" } }))) as { count: number };
    expect(out2.count).toBe(2);
  });

  it("memory_forget：软删可被面板 restore；createMemoryTools 无仓储返回空（不注册）", async () => {
    const repo = new MemoryRepository(new MemoryStorageDriver());
    const saved = await repo.save({ workspaceRoot: ROOT, title: "过时的经验条目", category: "项目" });
    const forget = createMemoryForgetTool({ memoryRepo: repo });
    const out = (await forget.execute(makeCtx({ args: { id: saved.id } }))) as { forgotten: boolean };
    expect(out.forgotten).toBe(true);
    expect((await repo.get(saved.id))?.status).toBe("archived");

    expect(createMemoryTools(undefined as never)).toEqual([]);
    expect(createMemoryTools({} as never)).toEqual([]);
  });
});

describe("secret 扫描（高置信规则）", () => {
  it("scanSecretHit 命中返回标签+打码样例；普通文本放行", () => {
    expect(scanSecretHit("正常经验：测试用 pnpm 跑")).toBeNull();
    const hit = scanSecretHit("带 sk-abcdefghijklmnopqrstuvwx 的句子");
    expect(hit?.label).toContain("API Key");
    expect(hit?.maskedSample).toBe("sk-…****");
    expect(scanSecretHit(undefined, "末尾 Bearer abcdefghijklmnopqrst 头")?.label).toBe("Bearer 凭据");
  });

  it("redactSecrets 同规则替换打码", () => {
    const out = redactSecrets("凭证 ghp_abcdefghijklmnopqrstuvwxyz012345 已轮换");
    expect(out).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz012345");
    expect(out).toContain("****");
  });
});

describe("SessionMemoryDigestStore（会话期快照）", () => {
  function makeRepo(driver: IStorageDriver): { repo: MemoryRepository; digestCalls(): number } {
    const repo = new MemoryRepository(driver);
    let calls = 0;
    const orig = repo.activeDigest.bind(repo);
    (repo as unknown as { activeDigest: typeof orig }).activeDigest = async (
      ...args: Parameters<typeof orig>
    ) => {
      calls++;
      return orig(...args);
    };
    return { repo, digestCalls: () => calls };
  }

  it("同会话 resolve 复用快照（只算一次）；不同会话各自计算；peek/invalidate", async () => {
    const { repo, digestCalls } = makeRepo(new MemoryStorageDriver());
    await repo.save({ workspaceRoot: ROOT, title: "快照样本条目", category: "环境" });
    const store = new SessionMemoryDigestStore();

    const s1 = await store.resolve(repo, "sess-a", ROOT, { maxChars: 1200, ttlDays: 30 });
    const s1again = await store.resolve(repo, "sess-a", ROOT, { maxChars: 1200, ttlDays: 30 });
    expect(s1again).toBe(s1); // 同一对象复用（逐字节稳定）
    expect(digestCalls()).toBe(1);
    expect(s1.text).toContain("快照样本条目");

    const s2 = await store.resolve(repo, "sess-b", ROOT, { maxChars: 1200, ttlDays: 30 });
    expect(digestCalls()).toBe(2);
    expect(s2.text).toBe(s1.text); // 数据相同 → 文本一致，但快照独立

    expect(store.peek("sess-a")?.text).toContain("快照样本条目");
    expect(store.peek("nope")).toBeUndefined();
    store.invalidate("sess-a");
    expect(store.peek("sess-a")).toBeUndefined();
    store.invalidate();
    expect(store.peek("sess-b")).toBeUndefined();
  });

  it("digest 文本读出侧打码（防历史脏数据）", async () => {
    const driver = new MemoryStorageDriver();
    const repo = new MemoryRepository(driver);
    // 绕过写入口直接铺脏数据（模拟规则升级前入库的条目）
    await driver.set("memory_items", "dirty-1", {
      id: "dirty-1",
      workspaceRoot: ROOT,
      title: "网关密钥形如 sk-abcdefghijklmnopqrstuvwx",
      category: "环境",
      status: "active",
      confidence: 80,
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000,
    });
    const store = new SessionMemoryDigestStore();
    const snap = await store.resolve(repo, "sess-a", ROOT, { maxChars: 1200, ttlDays: 0 });
    expect(snap.text).not.toContain("sk-abcdefghijklmnopqrstuvwx");
    expect(snap.text).toContain("****");
  });

  it("LRU 驱逐：命中重排（活跃会话不驱逐），超出 maxSessions 淘汰最久未用", async () => {
    const { repo } = makeRepo(new MemoryStorageDriver());
    const store = new SessionMemoryDigestStore(2);
    await store.resolve(repo, "s1", ROOT, { maxChars: 100, ttlDays: 0 });
    await store.resolve(repo, "s2", ROOT, { maxChars: 100, ttlDays: 0 });
    await store.resolve(repo, "s1", ROOT, { maxChars: 100, ttlDays: 0 }); // 命中重排：s1 变最新
    await store.resolve(repo, "s3", ROOT, { maxChars: 100, ttlDays: 0 }); // 驱逐 s2（而非 s1）
    expect(store.peek("s2")).toBeUndefined();
    expect(store.peek("s1")).toBeDefined();
    expect(store.peek("s3")).toBeDefined();
  });
});

describe("memory-digest 提示块", () => {
  const digestText = "- [环境] rg 不可用需 grep 兜底\n（另有 1 条未展示，可用 memory_recall 按关键词检索全文）";

  it("buildMemoryDigestBlock：正文空不产块；有正文带使用指引", () => {
    expect(buildMemoryDigestBlock("  ")).toBe("");
    const block = buildMemoryDigestBlock(digestText);
    expect(block).toContain("## 工作区记忆（跨会话经验）");
    expect(block).toContain("memory_recall");
    expect(block).toContain(digestText);
  });

  it("块序固定：memory-digest 位于 mcp-servers 与 finish-task 之间；缺省不注入零扰动", () => {
    const opts = { workspace: { rootPath: "/tmp", systemInstruction: "" } as never };
    const blocks = buildSystemPromptBlocks({
      ...opts,
      memoryDigest: digestText,
    } as never);
    const ids = blocks.map((b) => b.id);
    expect(ids.indexOf("memory-digest")).toBeGreaterThan(ids.indexOf("mcp-servers"));
    expect(ids.indexOf("memory-digest")).toBeLessThan(ids.indexOf("finish-task"));

    // 缺省：块出现在审视面但 omitted（empty），join 输出不含记忆内容
    const plain = buildSystemPromptBlocks(opts as never);
    const memBlock = plain.find((b) => b.id === "memory-digest")!;
    expect(memBlock.text).toBe("");
    expect(memBlock.omittedReason).toBe("empty");
    expect(buildSystemPrompt(opts as never)).not.toContain("工作区记忆");
  });
});

/** agent-loop 端到端 harness（对齐 context-tools-agentloop.test.ts 模式） */
class RecordingMockDriver extends MockDriver {
  requests: ModelDriverRequest[] = [];
  override async *generateStream(req: ModelDriverRequest) {
    this.requests.push(req);
    yield* super.generateStream(req);
  }
}

async function runMemoryTurn(opts: {
  memoryPatch?: Record<string, unknown>;
  seedMemories?: boolean;
  turns?: number;
  /** 经 tool_configs 禁用的工具名（验证 memory 三件豁免 + 其他工具照常生效） */
  disableTools?: string[];
  /** 模型脚本（缺省单步文本回复） */
  script?: MockScript;
}) {
  const driver = new MemoryStorageDriver();
  const workspaceRepo = new WorkspaceRepository(driver);
  const sessionRepo = new SessionRepository(driver);
  const settingsRepo = new SettingsRepository(driver);
  const harnessConfigRepo = new HarnessConfigRepository(driver);
  const configResolver = new ConfigResolver(harnessConfigRepo);
  const toolRegistry = new ToolRegistry();
  const mockDriver = new RecordingMockDriver();
  const toolConfigRepo = new ToolConfigRepository(driver);
  for (const name of opts.disableTools ?? []) {
    await toolConfigRepo.setEnabled(name, false);
  }

  const memoryRepo = new MemoryRepository(driver);
  let digestCalls = 0;
  const origDigest = memoryRepo.activeDigest.bind(memoryRepo);
  (memoryRepo as unknown as { activeDigest: typeof origDigest }).activeDigest = async (
    ...args: Parameters<typeof origDigest>
  ) => {
    digestCalls++;
    return origDigest(...args);
  };

  if (opts.seedMemories) {
    await memoryRepo.save({ workspaceRoot: ROOT, title: "端到端样本：rg 不可用需 grep 兜底", category: "环境" });
  }
  if (opts.memoryPatch) {
    await harnessConfigRepo.patchNamespace("memory", opts.memoryPatch);
  }
  for (const t of createMemoryTools({
    memoryRepo,
    loadMemoryConfig: () => configResolver.resolve("memory"),
  })) {
    toolRegistry.register(t);
  }
  // 对照组：普通系统工具（验证 tool_configs 对非 memory 工具照常生效）
  toolRegistry.register(createContextStatusTool());
  mockDriver.setScript(
    opts.script ?? { steps: [[{ type: "text", text: "收到" }]] }
  );

  const ws = await workspaceRepo.create({ name: "ws", rootPath: ROOT, permission: "read-write" });
  const session = await sessionRepo.create({ workspaceId: ws.id, title: "s" });
  await settingsRepo.createProfile({
    id: "test-model",
    name: "Test Model",
    provider: "openai",
    model: "test-mock-model",
    isDefault: true,
  });

  const loop = new AgentLoop({
    workspaceRepo,
    sessionRepo,
    settingsRepo,
    toolConfigRepo,
    configResolver,
    toolRegistry,
    actionHub: new ActionHub(),
    modelDriver: mockDriver,
    memoryRepo,
    sessionMemoryDigest: new SessionMemoryDigestStore(),
  });

  const turns = opts.turns ?? 1;
  const events: HarnessStreamEvent[] = [];
  for (let i = 0; i < turns; i++) {
    for await (const evt of loop.runTurn({
      workspaceId: ws.id,
      sessionId: session.id,
      prompt: `turn ${i}`,
      permission: "auto",
    })) {
      events.push(evt);
    }
  }

  const systemContents = mockDriver.requests.map(
    (r) => (r.messages ?? []).find((m: { role: string }) => m.role === "system")?.content as string
  );
  const toolNames = (mockDriver.requests[0]?.tools ?? []).map(
    (t: { function: { name: string } }) => t.function.name
  );
  return { systemContents, toolNames, digestCalls: () => digestCalls, events, memoryRepo };
}

describe("agent-loop 端到端（TASK-179 注入与可见性）", () => {
  it("use=true：digest 注入系统提示；同会话两轮逐字节一致且 activeDigest 只算一次", async () => {
    const { systemContents, toolNames, digestCalls } = await runMemoryTurn({
      memoryPatch: { use: true },
      seedMemories: true,
      turns: 2,
    });
    expect(systemContents).toHaveLength(2);
    expect(systemContents[0]).toContain("## 工作区记忆（跨会话经验）");
    expect(systemContents[0]).toContain("端到端样本：rg 不可用需 grep 兜底");
    // KV-cache 口径：第二轮系统提示与第一轮逐字节一致（快照复用，touch 不引发重排）
    expect(systemContents[1]).toBe(systemContents[0]);
    expect(digestCalls()).toBe(1); // 会话期快照：首轮计算，次轮复用
    // 工具可见：use=true + generate=true（默认）→ 三件全暴露
    expect(toolNames).toContain("memory_save");
    expect(toolNames).toContain("memory_recall");
    expect(toolNames).toContain("memory_forget");
  });

  it("默认 use=false：不注入摘要块、recall 隐藏；generate 默认 true 保留写入对", async () => {
    const { systemContents, toolNames } = await runMemoryTurn({ seedMemories: true });
    expect(systemContents[0]).not.toContain("工作区记忆");
    expect(systemContents[0]).not.toContain("端到端样本");
    expect(toolNames).toContain("memory_save");
    expect(toolNames).not.toContain("memory_recall");
    expect(toolNames).toContain("memory_forget");
  });

  it("generate=false：save/forget 隐藏；use=true 时 recall 可见且摘要照常注入", async () => {
    const { systemContents, toolNames } = await runMemoryTurn({
      memoryPatch: { use: true, generate: false },
      seedMemories: true,
    });
    expect(systemContents[0]).toContain("## 工作区记忆（跨会话经验）");
    expect(toolNames).not.toContain("memory_save");
    expect(toolNames).not.toContain("memory_forget");
    expect(toolNames).toContain("memory_recall");
  });

  it("tool_configs 残留豁免：memory 三件不受 per-tool 禁用影响，其他工具照常被禁（评审拍板）", async () => {
    const { toolNames } = await runMemoryTurn({
      memoryPatch: { use: true, generate: true },
      disableTools: ["memory_save", "context_status"],
    });
    expect(toolNames).toContain("memory_save"); // tool_configs 残留被豁免（memory 命名空间是唯一开关来源）
    expect(toolNames).not.toContain("context_status"); // 其他工具：tool_configs 照常生效
    expect(toolNames).toContain("memory_recall");
  });

  it("执行期守卫豁免：tool_configs 禁用 memory_save 后模型仍可真实调用成功", async () => {
    const { memoryRepo } = await runMemoryTurn({
      memoryPatch: { use: true, generate: true },
      disableTools: ["memory_save"],
      script: {
        steps: [
          [
            {
              type: "tool_call",
              id: "c1",
              name: "memory_save",
              arguments: { title: "守卫豁免样本：能真实落库即未被拦截", category: "环境" },
            },
          ],
          [{ type: "text", text: "done" }],
        ],
      },
    });
    const list = await memoryRepo.listByWorkspace(ROOT);
    expect(list.some((m) => m.title.includes("守卫豁免样本"))).toBe(true);
  });
});
