import { describe, expect, it } from "vitest";
import { createStewardTools } from "../src/tools/steward/index.js";
import { STEWARD_TOOLSET } from "../src/core/mode-resolver.js";
import type { SessionExecutionHub } from "../src/core/session-execution-hub.js";
import type { SessionEntity, TurnEntity } from "../src/storage/interfaces.js";
import type { HarnessTool } from "../src/core/types.js";

/**
 * session_turn_detail（轮级详情）单测：数据源 = session 仓储的持久化轮次
 * （TASK-092 拆表模型，本地/Redis 形态通吃——eventLog 仅 Redis 有，不能作依赖）。
 */

function makeTools(sessions: SessionEntity[]): HarnessTool[] {
  const hub = {
    isRunning: (id: string) => id === "s1",
  } as unknown as SessionExecutionHub;
  return createStewardTools({
    workspaceRepo: { list: async () => [] } as never,
    sessionRepo: {
      list: async () => sessions,
      get: async (id: string) => sessions.find((s) => s.id === id) ?? null,
    } as never,
    executionHub: hub,
    defaultPermissionMode: "review",
  });
}

function toolOf(sessions: SessionEntity[]): HarnessTool {
  const hit = makeTools(sessions).find((t) => t.name === "session_turn_detail");
  if (!hit) throw new Error("tool not found");
  return hit;
}

async function run(sessions: SessionEntity[], args: Record<string, unknown>): Promise<any> {
  return await toolOf(sessions).execute({ toolCallId: "tc_1", args } as never);
}

function turn(partial: Partial<TurnEntity> & { id: string }): TurnEntity {
  return {
    sessionId: "s1",
    prompt: "跑一下",
    content: "",
    status: "done",
    stepCount: 1,
    checkpoints: [],
    ...partial,
  } as TurnEntity;
}

const SESSION = {
  id: "s1",
  title: "修审批链路",
  workspaceId: "w1",
  turnCount: 3,
  updatedAt: 1,
  turns: [
    turn({ id: "t1", content: "第一轮：完成了 A 模块拆分", prompt: "拆 A 模块", stepCount: 3, telemetry: { durationMs: 1000, totalTokens: 100, laneEventsCount: 0 } }),
    turn({
      id: "t2",
      content: "第二轮：测试全绿",
      prompt: "跑测试",
      stepCount: 2,
      telemetry: {
        durationMs: 2000,
        totalTokens: 300,
        laneEventsCount: 2,
        events: [
          { id: "e1", at: 1, lane: "tool", role: "tool", title: "bash_run", detail: "pnpm test" },
          { id: "e2", at: 2, lane: "model", role: "assistant", title: "回复" },
        ],
      } as never,
    }),
    turn({ id: "t3", content: "", status: "running", prompt: "第三轮任务中", stepCount: 0 }),
  ],
} as unknown as SessionEntity;

describe("steward session_turn_detail", () => {
  it("在管家工具集与 STEWARD_TOOLSET 白名单中", () => {
    const names = makeTools([SESSION]).map((t) => t.name);
    expect(names).toContain("session_turn_detail");
    expect(STEWARD_TOOLSET.has("session_turn_detail")).toBe(true);
  });

  it("不带 turn：返回各轮结论清单（状态/截断预览/步数/tokens）", async () => {
    const out = await run([SESSION], { sessionId: "s1" });
    expect(out.turns).toHaveLength(3);
    expect(out.turns[1]).toMatchObject({ turn: 2, status: "done", conclusion: "第二轮：测试全绿", steps: 2, tokens: 300 });
    expect(out.hint).toContain("指定 turn");
  });

  it("带 turn：返回该轮完整结论、prompt 与工具动作序列", async () => {
    const out = await run([SESSION], { sessionId: "s1", turn: 2 });
    expect(out.conclusion).toBe("第二轮：测试全绿");
    expect(out.prompt).toBe("跑测试");
    expect(out.toolCalls).toEqual([{ toolName: "bash_run", summary: "pnpm test" }]);
    expect(out.tokens).toBe(300);
    expect(out.turnId).toBe("t2");
  });

  it("运行中的轮：content 尚未落库，返回 status=running（诚实）", async () => {
    const out = await run([SESSION], { sessionId: "s1", turn: 3 });
    expect(out.status).toBe("running");
    expect(out.conclusion).toBe("");
  });

  it("轮号不存在：报错并列出可用轮号", async () => {
    const out = await run([SESSION], { sessionId: "s1", turn: 9 });
    expect(out.error).toContain("第 9 轮不存在");
    expect(out.error).toContain("1、2、3");
  });

  it("会话不存在 / 无轮次", async () => {
    const missing = await run([SESSION], { sessionId: "missing" });
    expect(missing.error).toContain("不存在");
    const empty = await run([{ ...SESSION, turns: [] } as unknown as SessionEntity], { sessionId: "s1" });
    expect(empty.error).toContain("暂无轮次");
    expect(empty.fallback).toMatchObject({ id: "s1", turnCount: 3 });
  });

  it("错误轮带 errorMessage 透出（终态成因可见）", async () => {
    const errored = [{ ...SESSION, turns: [turn({ id: "t1", status: "error", errorMessage: "模型 429" })] } as unknown as SessionEntity];
    const out = await run(errored, { sessionId: "s1", turn: 1 });
    expect(out.status).toBe("error");
    expect(out.errorMessage).toBe("模型 429");
  });
});

describe("session_send 缺省权限档（bug：启动值快照 → 运行期改档不生效）", () => {
  it("传 getter 时每次派发惰性解析：改档后下次 session_send 即生效", async () => {
    const claimed: Array<string | undefined> = [];
    let setting = "review"; // 模拟配置中心的 defaultPermissionMode
    const hub = {
      isRunning: () => false,
      getEventLog: () => undefined,
      claimTurn: async (req: { permission?: string }) => {
        claimed.push(req.permission);
        return { ok: true as const, turnId: "t1" };
      },
    } as unknown as SessionExecutionHub;
    const tools = createStewardTools({
      workspaceRepo: { list: async () => [] } as never,
      sessionRepo: {
        list: async () => [],
        get: async () => ({ id: "s2", title: "任务", workspaceId: "w1" }),
      } as never,
      executionHub: hub,
      // 修复后的接线形态：getter 惰性解析
      defaultPermissionMode: async () => setting,
    });
    const send = tools.find((t) => t.name === "session_send")!;
    const run = () => send.execute({ toolCallId: "tc", args: { sessionId: "s2", prompt: "跑" } } as never);

    setting = "review";
    await run();
    expect(claimed[0]).toBe("review");

    setting = "auto"; // 运行期在设置里改档
    await run();
    expect(claimed[1]).toBe("auto"); // 下次派发即生效（此前闭包捕获 "review" 不变）
  });

  it("目标会话显式 permission 优先于 getter 兜底", async () => {
    const claimed: Array<string | undefined> = [];
    const hub = {
      isRunning: () => false,
      getEventLog: () => undefined,
      claimTurn: async (req: { permission?: string }) => {
        claimed.push(req.permission);
        return { ok: true as const, turnId: "t1" };
      },
    } as unknown as SessionExecutionHub;
    const tools = createStewardTools({
      workspaceRepo: { list: async () => [] } as never,
      sessionRepo: {
        list: async () => [],
        get: async () => ({ id: "s2", title: "任务", workspaceId: "w1", permission: "readonly" }),
      } as never,
      executionHub: hub,
      defaultPermissionMode: async () => "auto",
    });
    const send = tools.find((t) => t.name === "session_send")!;
    await send.execute({ toolCallId: "tc", args: { sessionId: "s2", prompt: "跑" } } as never);
    expect(claimed[0]).toBe("readonly"); // 会话档优先
  });
});

describe("S1/S2 独立评审补钉", () => {
  function longSession(): SessionEntity {
    return {
      id: "s9",
      title: "长轮会话",
      workspaceId: "w1",
      turnCount: 1,
      updatedAt: 1,
      turns: [
        turn({
          id: "t9",
          content: "长".repeat(6000), // 远超 4000 上限
          prompt: "大活",
          stepCount: 40,
          telemetry: {
            durationMs: 9000,
            totalTokens: 900,
            laneEventsCount: 40,
            events: Array.from({ length: 50 }, (_, i) => ({
              id: `e${i}`,
              at: i,
              lane: "tool",
              role: "tool",
              title: "bash_run",
              detail: `命令 ${i}`,
            })),
          } as never,
        }),
      ],
    } as unknown as SessionEntity;
  }

  it("S1: 指定 turn 视图有输出上限（conclusion 截断 + toolCalls 尾留 + truncated 标记）", async () => {
    const out = await run([longSession()], { sessionId: "s9", turn: 1 });
    expect(out.conclusion.length).toBeLessThanOrEqual(4000);
    expect(out.truncated).toBe(true);
    expect(out.truncatedNote).toContain("4000");
    expect(out.toolCalls.length).toBeLessThanOrEqual(30);
    expect(out.toolCalls.at(-1)?.summary).toContain("命令 49"); // 尾留（最近优先）
  });

  it("S1: 轮号错误消息有界（>30 轮给区间不给全清单）", async () => {
    const turns = Array.from({ length: 40 }, (_, i) =>
      turn({ id: `t${i}`, content: `轮${i}`, stepCount: 1 }),
    );
    const sess = { id: "s10", title: "x", workspaceId: "w1", turnCount: 40, turns } as unknown as SessionEntity;
    const out = await run([sess], { sessionId: "s10", turn: 99 });
    expect(out.error).toContain("共 40 轮");
    expect(out.error.length).toBeLessThan(100);
  });

  it("S1: 清单透出 availableTurns（与主文档 turnCount 不一致时可对齐）", async () => {
    const sess = { ...SESSION, turnCount: 5 } as unknown as SessionEntity; // 主文档 5，实际 3 行
    const out = await run([sess], { sessionId: "s1" });
    expect(out.availableTurns).toBe(3);
    expect(out.turnCount).toBe(5);
  });

  it("S2: makeStewardDefaultPermission 工厂——接线语义可直测（resolve 失败回退 review）", async () => {
    const { makeStewardDefaultPermission } = await import("../src/tools/steward/index.js");
    let setting = "auto";
    let shouldThrow = false;
    const get = makeStewardDefaultPermission({
      resolve: async () => {
        if (shouldThrow) throw new Error("storage down");
        return { defaultPermissionMode: setting };
      },
    });
    expect(await get()).toBe("auto");
    setting = "review";
    expect(await get()).toBe("review"); // 惰性：每次调用重新 resolve
    shouldThrow = true;
    expect(await get()).toBe("review"); // fail-closed 回退
  });
});

describe("端到端：真实 SessionRepository（拆表模型）读轮次", () => {
  it("经仓储 appendTurn 的真实轮次可被 session_turn_detail 读取（index 顺序正确）", async () => {
    const { SessionRepository } = await import("../src/storage/repositories/session.repository.js");
    const { SQLiteStorageDriver } = await import("../src/storage/drivers/sqlite.driver.js");
    const repo = new SessionRepository(new SQLiteStorageDriver(":memory:"));
    const ws = { id: "w1", name: "ws", rootPath: "/tmp", permission: "read-write" } as never;
    const created = await repo.create({ workspaceId: "w1" });
    void ws;
    await repo.appendTurn(created.id, {
      id: "tA", sessionId: created.id, prompt: "第一轮任务", content: "第一轮结论文本",
      status: "done", stepCount: 2, checkpoints: [],
    } as never);
    await repo.appendTurn(created.id, {
      id: "tB", sessionId: created.id, prompt: "第二轮任务", content: "第二轮结论文本",
      status: "done", stepCount: 1, checkpoints: [],
    } as never);
    const tools = createStewardTools({
      workspaceRepo: { list: async () => [] } as never,
      sessionRepo: repo as never,
      executionHub: { isRunning: () => false } as never,
      defaultPermissionMode: "review",
    });
    const tool = tools.find((t) => t.name === "session_turn_detail")!;
    const out = (await tool.execute({ toolCallId: "tc", args: { sessionId: created.id } } as never)) as {
      turns: Array<{ turn: number; conclusion: string }>;
    };
    expect(out.turns).toHaveLength(2);
    expect(out.turns[0]).toMatchObject({ turn: 1, conclusion: "第一轮结论文本" });
    expect(out.turns[1]).toMatchObject({ turn: 2, conclusion: "第二轮结论文本" });
  });
});
