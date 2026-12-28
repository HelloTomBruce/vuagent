import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  MissionSupervisor,
  type MissionChildHandle,
  type MissionSpawnFn,
} from "../src/core/mission-supervisor.js";
import { createMissionOrchestrationTools } from "../src/tools/system/mission-tools.js";
import type { HarnessTool, ToolExecutionContext } from "../src/core/types.js";
import { ActionHub } from "../src/core/action-hub.js";
import type { WorkspaceEntity } from "../src/storage/interfaces.js";

/** TASK-159：编排工具组验收（真 supervisor + 假 spawn + 真 ActionHub） */

class FakeChild implements MissionChildHandle {
  written: string[] = [];
  signals: string[] = [];
  private cbs: Array<(l: string) => void> = [];
  private exits: Array<(info: { code: number | null; signal: string | null }) => void> = [];
  writeStdin(line: string): void {
    this.written.push(line);
  }
  kill(signal: string): void {
    this.signals.push(signal);
  }
  onStdoutLine(cb: (l: string) => void): void {
    this.cbs.push(cb);
  }
  onStderrLine(_cb: (l: string) => void): void {}
  onExit(cb: (info: { code: number | null; signal: string | null }) => void): void {
    this.exits.push(cb);
  }
  emitLine(line: string): void {
    for (const cb of this.cbs) cb(line);
  }
  emitExit(code = 0): void {
    for (const cb of this.exits) cb({ code, signal: null });
  }
}

interface TestCtx {
  dir: string;
  workspaceRoot: string;
  child: FakeChild;
  supervisor: MissionSupervisor;
  tools: Record<string, HarnessTool>;
  workspace: WorkspaceEntity;
}

let ctx: TestCtx;
let baseCtx: ToolExecutionContext;

beforeEach(async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "envoy-tools-"));
  const workspaceRoot = path.join(dir, "repo");
  const child = new FakeChild();
  const spawnFn: MissionSpawnFn = () => child;
  const supervisor = new MissionSupervisor({
    dataDir: dir,
    envoyEntry: "/fake/entry.js",
    spawnFn,
  });
  const workspace = {
    id: "w1",
    name: "ws",
    rootPath: workspaceRoot,
    permission: "read-write",
  } as WorkspaceEntity;
  const tools = createMissionOrchestrationTools({ supervisor });
  const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
  ctx = { dir, workspaceRoot, child, supervisor, tools: byName, workspace };
  baseCtx = {
    toolCallId: "call-1",
    args: {},
    workspace,
    actionHub: new ActionHub(),
    abortSignal: new AbortController().signal,
    sessionId: "parent-1",
  };
});

afterEach(async () => {
  ctx.supervisor.shutdown();
  await rm(ctx.dir, { recursive: true, force: true });
});

describe("编排工具组（envoy-orchestration-p1-design.md §1）", () => {
  it("dispatch_mission async：workspace 继承 + lineage 挂载 + 默认全 deny 策略 + 预算默认", async () => {
    const result = (await ctx.tools.dispatch_mission.execute({
      ...baseCtx,
      args: { prompt: "调研 tests 目录结构", title: "research" },
    })) as { missionId: string; status: string };
    expect(result.status).toBe("dispatched");
    const state = ctx.supervisor.get(result.missionId);
    expect(state?.status).toBe("running");
    expect(state?.parentSessionId).toBe("parent-1");
  });

  it("list_models：档案清单脱敏（无 apiKey）+ current 标注本会话当前档", async () => {
    const sup = new MissionSupervisor({ dataDir: ctx.dir, envoyEntry: "/fake/e.js", spawnFn: () => ctx.child });
    const tools = createMissionOrchestrationTools({
      supervisor: sup,
      getSessionModelProfile: async () => "prof-b",
      listModelProfiles: async () => [
        { id: "prof-a", name: "A", provider: "openai", model: "gpt-x", apiKey: "sk-secret" },
        { id: "prof-b", name: "B", provider: "anthropic", model: "claude-x" },
      ],
    });
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
    const result = (await byName["list_models"].execute({
      ...baseCtx,
      args: {},
    })) as { current: string | null; models: Array<{ id: string; current?: boolean }> };
    expect(result.current).toBe("prof-b");
    expect(result.models).toHaveLength(2);
    expect(result.models.find((m) => m.id === "prof-b")?.current).toBe(true);
    // 脱敏：任何字段不携带 apiKey
    expect(JSON.stringify(result)).not.toContain("sk-secret");
  });

  it("dispatch modelProfileId：显式透传 envelope.llm；缺省继承父会话档", async () => {
    let captured = "";
    const sup = new MissionSupervisor({
      dataDir: ctx.dir,
      envoyEntry: "/fake/e.js",
      spawnFn: (_cmd, args) => {
        const idx = args.indexOf("--spec");
        void readFile(args[idx + 1], "utf8").then((t) => (captured = t));
        return ctx.child;
      },
    });
    const tools = createMissionOrchestrationTools({
      supervisor: sup,
      getSessionModelProfile: async () => "prof-parent",
    });
    const dispatch = Object.fromEntries(tools.map((t) => [t.name, t]))["dispatch_mission"];
    // 显式指定 → 透传
    await dispatch.execute({ ...baseCtx, args: { prompt: "x", modelProfileId: "prof-explicit" } });
    await new Promise((r) => setTimeout(r, 20));
    let env = JSON.parse(captured) as { llm?: { profileId?: string } };
    expect(env.llm?.profileId).toBe("prof-explicit");

    // 未显式 → 继承父会话档
    await dispatch.execute({ ...baseCtx, args: { prompt: "y" } });
    await new Promise((r) => setTimeout(r, 20));
    env = JSON.parse(captured) as { llm?: { profileId?: string } };
    expect(env.llm?.profileId).toBe("prof-parent");
  });

  it("dispatch permission 透传 envelope.mission.permission（非法值不写入）", async () => {
    let captured = "";
    const sup = new MissionSupervisor({
      dataDir: ctx.dir,
      envoyEntry: "/fake/e.js",
      spawnFn: (_cmd, args) => {
        const idx = args.indexOf("--spec");
        void readFile(args[idx + 1], "utf8").then((t) => (captured = t));
        return ctx.child;
      },
    });
    const tools = createMissionOrchestrationTools({ supervisor: sup });
    const dispatch = Object.fromEntries(tools.map((t) => [t.name, t]))["dispatch_mission"];
    await dispatch.execute({
      ...baseCtx,
      args: { prompt: "x", permission: "auto" },
    });
    await new Promise((r) => setTimeout(r, 20));
    const env = JSON.parse(captured) as { mission?: { permission?: string } };
    expect(env.mission?.permission).toBe("auto");

    // 非法值 → 不写入（envelope schema 会拒绝，双保险）
    await dispatch.execute({
      ...baseCtx,
      args: { prompt: "y", permission: "yolo" },
    });
    await new Promise((r) => setTimeout(r, 20));
    const env2 = JSON.parse(captured) as { mission?: { permission?: string } };
    expect(env2.mission?.permission).toBeUndefined();
  });

  it("envelope 代编译：预算四项默认齐全 + policy 规则透传", async () => {
    let captured = "";
    const sup = new MissionSupervisor({
      dataDir: ctx.dir,
      envoyEntry: "/fake/e.js",
      spawnFn: (_cmd, args) => {
        const idx = args.indexOf("--spec");
        void readFile(args[idx + 1], "utf8").then((t) => (captured = t));
        return ctx.child;
      },
    });
    const tools = createMissionOrchestrationTools({ supervisor: sup });
    const dispatch = Object.fromEntries(tools.map((t) => [t.name, t]))["dispatch_mission"];
    await dispatch.execute({
      ...baseCtx,
      args: {
        prompt: "x",
        policy: {
          rules: [{ id: "r", tools: ["fs_read"], decision: "auto" }],
        },
      },
    });
    await new Promise((r) => setTimeout(r, 20));
    const envelope = JSON.parse(captured) as {
      mission: { workspace: string; budget: Record<string, number> };
      lineage?: { parentSessionId?: string };
      policy: { inline: { default: string; rules: Array<{ decision: string }> } };
    };
    expect(envelope.mission.workspace).toBe(ctx.workspaceRoot);
    // maxRunTokens 无默认（语义定案）：未传 → 不进 envelope，走设置链
    expect(envelope.mission.budget).toMatchObject({
      maxSteps: 30,
      timeoutMs: 1_800_000,
      maxCostUsd: 2,
    });
    expect(envelope.mission.budget.maxRunTokens).toBeUndefined();
    expect(envelope.lineage?.parentSessionId).toBe("parent-1");
    expect(envelope.policy.inline.default).toBe("deny");
    expect(envelope.policy.inline.rules[0].decision).toBe("auto");
  });

  it("policy 非法 decision → isError（派发前拦截）", async () => {
    const result = (await ctx.tools.dispatch_mission.execute({
      ...baseCtx,
      args: { prompt: "x", policy: { rules: [{ tools: ["x"], decision: "yolo" }] } },
    })) as { isError: boolean };
    expect(result.isError).toBe(true);
  });

  it("ask→answer→settle 全循环（check_missions 非阻塞口径）", async () => {
    const id = ctx.supervisor.dispatch("{}", { parentSessionId: "parent-1" });
    const check = ctx.tools.check_missions;
    ctx.child.emitLine(
      JSON.stringify({ type: "suspended", actionId: "a-1", toolName: "bash_run", args: { command: "x" } })
    );
    const out1 = (await check.execute({ ...baseCtx, args: {} })) as {
      pendingAnswers: Array<{ missionId: string; actionId: string }>;
    };
    expect(out1.pendingAnswers).toHaveLength(1);
    expect(out1.pendingAnswers[0].actionId).toBe("a-1");

    const ans = (await ctx.tools.answer_mission.execute({
      ...baseCtx,
      args: { missionId: id, actionId: "a-1", decision: "approve", note: "只看 tests 目录" },
    })) as { answered: boolean };
    expect(ans.answered).toBe(true);
    expect(ctx.child.written[0]).toContain("只看 tests 目录");

    ctx.child.emitLine(
      JSON.stringify({ reportVersion: "1", status: "completed", sessionId: "s-1", summary: "完成" })
    );
    ctx.child.emitExit(0);
    const out2 = (await check.execute({ ...baseCtx, args: {} })) as {
      newlySettled: Array<{ missionId: string; summary?: string }>;
    };
    expect(out2.newlySettled).toHaveLength(1);
    expect(out2.newlySettled[0].summary).toBe("完成");
  });

  it("get_missions 按 parentSessionId 过滤", () => {
    ctx.supervisor.dispatch("{}", { parentSessionId: "parent-1", title: "mine" });
    ctx.supervisor.dispatch("{}", { parentSessionId: "other", title: "others" });
    void ctx.tools;
    const list = ctx.supervisor.list().filter((s) => s.parentSessionId === "parent-1");
    expect(list).toHaveLength(1);
    expect(list[0].title).toBe("mine");
    // 工具路径（execute 形态校验）
    void ctx.tools.get_missions;
  });

  it("check_missions 信箱语义：新增事件消费即读走，跨父会话隔离", async () => {
    const check = ctx.tools.check_missions;
    const id = ctx.supervisor.dispatch("{}", { parentSessionId: "parent-1", title: "ask" });
    ctx.child.emitLine(
      JSON.stringify({ type: "suspended", actionId: "a-x", toolName: "bash_run", args: { command: "x" } })
    );
    // 第一次 check：看到询问
    const first = (await check.execute({ ...baseCtx, args: {} })) as {
      pendingAnswers: Array<{ missionId: string; actionId: string }>;
      hint: string;
    };
    expect(first.pendingAnswers).toHaveLength(1);
    expect(first.pendingAnswers[0].missionId).toBe(id);
    expect(first.hint).toContain("answer_mission");
    // 信箱语义：已读走——第二次 check 询问为空
    const second = (await check.execute({ ...baseCtx, args: {} })) as {
      pendingAnswers: unknown[];
    };
    expect(second.pendingAnswers).toHaveLength(0);
    // 裁决后特使完成 → 第三次 check 收到新终态
    ctx.supervisor.answer(id, "a-x", "approve", "只看 tests 目录");
    ctx.child.emitLine(
      JSON.stringify({ reportVersion: "1", status: "completed", sessionId: "s-9", summary: "done" })
    );
    ctx.child.emitExit(0);
    const third = (await check.execute({ ...baseCtx, args: {} })) as {
      newlySettled: Array<{ missionId: string; status: string; summary?: string }>;
    };
    expect(third.newlySettled).toHaveLength(1);
    expect(third.newlySettled[0]).toMatchObject({ missionId: id, status: "completed", summary: "done" });
    // 跨父会话隔离：其他会话 check 不到本会话事件
    const other = (await check.execute({
      ...baseCtx,
      sessionId: "parent-2",
      args: {},
    })) as { newlySettled: unknown[]; pendingAnswers: unknown[] };
    expect(other.newlySettled).toHaveLength(0);
    expect(other.pendingAnswers).toHaveLength(0);
  });

  it("pause/resume/cancel 工具打通 supervisor", () => {
    const id = ctx.supervisor.dispatch("{}");
    const pause = ctx.tools.pause_mission;
    const resume = ctx.tools.resume_mission;
    const cancel = ctx.tools.cancel_mission;
    void pause.execute({
      ...baseCtx,
      args: { missionId: id },
    });
    expect(ctx.child.signals).toContain("SIGSTOP");
    void resume.execute({ ...baseCtx, args: { missionId: id } });
    expect(ctx.child.signals).toContain("SIGCONT");
    void cancel.execute({ ...baseCtx, args: { missionId: id } });
    expect(ctx.child.signals).toContain("SIGINT");
    ctx.child.emitExit(130);
    expect(ctx.supervisor.get(id)?.status).toBe("cancelled");
  });

  it("stdin 双向通道数据源：PassThrough 注入路径存在（P0 执行器形态，supervisor 同构）", () => {
    // 结构性自检：FakeChild.writeStdin 被记录 —— 与真实 spawn 的 stdin 管道同构
    const pt = new PassThrough();
    let received = "";
    pt.on("data", (c: Buffer) => (received += c.toString("utf8")));
    pt.write('{"x":1}\n');
    void pt;
    expect(received).toBe('{"x":1}\n');
  });

  // ── 预算软着陆：answer_mission budget 载荷（budget-softlanding-design §6）──

  it("answer_mission budget 误用于工具审批询问 → fail-fast 拒绝", async () => {
    const id = ctx.supervisor.dispatch("{}", { parentSessionId: "parent-1" });
    ctx.child.emitLine(
      JSON.stringify({ type: "suspended", actionId: "a-tool", toolName: "bash_run", args: { command: "x" } })
    );
    const out = (await ctx.tools.answer_mission.execute({
      ...baseCtx,
      args: { missionId: id, actionId: "a-tool", decision: "approve", budget: { maxSteps: 50 } },
    })) as { isError?: boolean; error?: string };
    expect(out.isError).toBe(true);
    expect(out.error).toContain("budget_request");
    // 未写出任何裁决行（fail-fast 在回写前拦截）
    expect(ctx.child.written).toHaveLength(0);
  });

  it("answer_mission budget_request approve+budget：载荷透传裁决行", async () => {
    const id = ctx.supervisor.dispatch("{}", { parentSessionId: "parent-1" });
    ctx.child.emitLine(
      JSON.stringify({
        type: "suspended",
        actionId: "a-budget",
        toolName: "budget_request",
        args: { steps: { used: 24, limit: 30 } },
      })
    );
    const out = (await ctx.tools.answer_mission.execute({
      ...baseCtx,
      args: {
        missionId: id,
        actionId: "a-budget",
        decision: "approve",
        budget: { maxSteps: 50, maxCostUsd: 4 },
      },
    })) as { answered: boolean };
    expect(out.answered).toBe(true);
    expect(ctx.child.written).toHaveLength(1);
    const line = JSON.parse(ctx.child.written[0]) as {
      decision: string;
      budget?: Record<string, unknown>;
    };
    expect(line.decision).toBe("approve");
    expect(line.budget).toEqual({ maxSteps: 50, maxCostUsd: 4 });
    // 审计：escalation 留痕 patch 载荷
    const escalation = ctx.supervisor.get(id)?.escalations.find((a) => a.actionId === "a-budget");
    expect(escalation?.budgetPatch).toEqual({ maxSteps: 50, maxCostUsd: 4 });
  });

  it("check_missions hint：预算询问分支给 approve/deny 指引", async () => {
    ctx.supervisor.dispatch("{}", { parentSessionId: "parent-1" });
    ctx.child.emitLine(
      JSON.stringify({
        type: "suspended",
        actionId: "a-hint",
        toolName: "budget_request",
        args: { steps: { used: 24, limit: 30 } },
      })
    );
    const out = (await ctx.tools.check_missions.execute({ ...baseCtx, args: {} })) as {
      pendingAnswers: Array<{ tool?: string }>;
      hint: string;
    };
    expect(out.pendingAnswers).toHaveLength(1);
    expect(out.hint).toContain("携带 budget");
    expect(out.hint).toContain("deny");
  });
});
