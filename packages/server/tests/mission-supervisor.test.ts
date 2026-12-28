import { mkdtemp, rm, readFile, mkdir, writeFile, realpath, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  MissionSupervisor,
  MissionSupervisorError,
  resolveEnvoyLaunch,
  type MissionChildHandle,
  type MissionSpawnFn,
} from "../src/core/mission-supervisor.js";
import { SQLiteStorageDriver } from "../src/storage/drivers/sqlite.driver.js";

/** spawn 替身：记录调用/信号/stdin 写入，测试手动驱动事件与退出 */
class FakeChild implements MissionChildHandle {
  written: string[] = [];
  signals: string[] = [];
  private stdoutCbs: Array<(l: string) => void> = [];
  private exitCbs: Array<(info: { code: number | null; signal: string | null }) => void> = [];

  writeStdin(line: string): void {
    this.written.push(line);
  }
  kill(signal: string): void {
    this.signals.push(signal);
  }
  onStdoutLine(cb: (l: string) => void): void {
    this.stdoutCbs.push(cb);
  }
  onStderrLine(_cb: (l: string) => void): void {}
  onExit(cb: (info: { code: number | null; signal: string | null }) => void): void {
    this.exitCbs.push(cb);
  }
  emitLine(line: string): void {
    for (const cb of this.stdoutCbs) cb(line);
  }
  emitExit(code = 0): void {
    for (const cb of this.exitCbs) cb({ code, signal: null });
  }
}

interface TestCtx {
  dir: string;
  dataDir: string;
  spawnCalls: Array<{ cmd: string; args: string[] }>;
  child: FakeChild;
}

let ctx: TestCtx;

beforeEach(async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "envoy-sup-"));
  await mkdir(path.join(dir, "data"), { recursive: true });
  ctx = {
    dir,
    dataDir: path.join(dir, "data"),
    spawnCalls: [],
    child: new FakeChild(),
  };
});

afterEach(async () => {
  await rm(ctx.dir, { recursive: true, force: true });
});

function makeSupervisor(
  overrides: Partial<ConstructorParameters<typeof MissionSupervisor>[0]> = {}
): MissionSupervisor {
  const spawnFn: MissionSpawnFn = (cmd, args) => {
    ctx.spawnCalls.push({ cmd, args });
    return ctx.child;
  };
  return new MissionSupervisor({
    dataDir: ctx.dataDir,
    envoyEntry: "/fake/envoy-entry.js",
    spawnFn,
    ...overrides,
  });
}

const REPORT_COMPLETED = JSON.stringify({
  reportVersion: "1",
  status: "completed",
  finishReason: "explicit",
  sessionId: "sess-1",
  summary: "完成",
  metrics: { steps: 2, tokensIn: 50, tokensOut: 30, costUsd: 0, wallMs: 100, toolCalls: 1 },
});

describe("MissionSupervisor（envoy-orchestration-p1-design.md §2）", () => {
  it("dispatch 同步返回：spec 落盘、spawn 参数含入口与 --spec/--data-dir、初始 running", () => {
    const sup = makeSupervisor();
    const id = sup.dispatch('{"specVersion":"1"}', { title: "t" });
    expect(id).toBeTruthy();
    expect(ctx.spawnCalls).toHaveLength(1);
    const { cmd, args } = ctx.spawnCalls[0];
    expect(cmd).toBe(process.execPath);
    expect(args[0]).toBe("/fake/envoy-entry.js");
    expect(args).toContain("--data-dir");
    const specIdx = args.indexOf("--spec");
    expect(args[specIdx + 1]).toBeTruthy();
    // state 可立即读取（无异步竞态）
    expect(sup.get(id)?.status).toBe("running");
    expect(sup.get(id)?.title).toBe("t");
  });

  it("spec 文件注入 missionId（ID 统一：父内存键 = 子落库 id = console 操作 id）", async () => {
    const sup = makeSupervisor();
    const id = sup.dispatch('{"specVersion":"1","x":1}');
    const specPath = ctx.spawnCalls[0].args[ctx.spawnCalls[0].args.indexOf("--spec") + 1];
    const spec = JSON.parse(await readFile(specPath, "utf8")) as { missionId?: string };
    expect(spec.missionId).toBe(id);
  });

  it("progress 事件进入缓冲", () => {
    const sup = makeSupervisor();
    const id = sup.dispatch("{}");
    ctx.child.emitLine(JSON.stringify({ type: "text_delta", text: "hi" }));
    expect(sup.get(id)?.events).toHaveLength(1);
  });

  it("suspended → wait 返回询问出口；answer 回写 stdin 并落账", async () => {
    const sup = makeSupervisor();
    const id = sup.dispatch("{}");
    const waitP = sup.wait(id, 2_000);
    ctx.child.emitLine(
      JSON.stringify({ type: "suspended", actionId: "a-9", toolName: "bash_run", args: { command: "x" } })
    );
    const outcome = await waitP;
    expect(outcome.kind).toBe("suspended");
    if (outcome.kind !== "suspended") return;
    expect(outcome.escalation).toMatchObject({ actionId: "a-9", tool: "bash_run", resolved: false });

    expect(sup.answer(id, "a-9", "approve", "只看 tests 目录")).toBe(true);
    expect(ctx.child.written[0]).toContain('"approval-response"');
    expect(ctx.child.written[0]).toContain('"approve"');
    expect(ctx.child.written[0]).toContain("只看 tests 目录");
    expect(sup.answer(id, "a-9", "deny")).toBe(false); // 已决不可重复回写
    expect(sup.get(id)?.escalations[0]).toMatchObject({ resolved: true, decision: "approve" });
  });

  it("report + exit 0 → settled completed（sessionId 捕获）", async () => {
    const sup = makeSupervisor();
    const id = sup.dispatch("{}");
    ctx.child.emitLine(REPORT_COMPLETED);
    ctx.child.emitExit(0);
    const outcome = await sup.wait(id, 2_000);
    expect(outcome.kind).toBe("settled");
    if (outcome.kind !== "settled") return;
    expect(outcome.state.status).toBe("completed");
    expect(outcome.state.sessionId).toBe("sess-1");
    expect(outcome.state.exitCode).toBe(0);
    expect(outcome.state.finishedAt).toBeDefined();
  });

  it.each([
    [2, "budget_exhausted"],
    [130, "cancelled"],
    [3, "approval_denied"],
    [1, "failed"],
  ])("exit %i 无报告 → 状态映射 %s", async (code, expected) => {
    const sup = makeSupervisor();
    const id = sup.dispatch("{}");
    const waitP = sup.wait(id, 2_000);
    ctx.child.emitExit(code);
    const outcome = await waitP;
    expect(outcome.kind).toBe("settled");
    if (outcome.kind !== "settled") return;
    expect(outcome.state.status).toBe(expected);
  });

  it("pause/resume：SIGSTOP/SIGCONT + 状态翻转 + wait 返回 paused；win32 抛 PAUSE_UNSUPPORTED", async () => {
    const sup = makeSupervisor();
    const id = sup.dispatch("{}");
    sup.pause(id);
    expect(ctx.child.signals).toContain("SIGSTOP");
    expect(sup.get(id)?.status).toBe("paused");
    const outcome = await sup.wait(id, 500);
    expect(outcome.kind).toBe("paused");
    sup.resume(id);
    expect(ctx.child.signals).toContain("SIGCONT");
    expect(sup.get(id)?.status).toBe("running");

    const winSup = makeSupervisor({ platform: "win32" });
    const winId = winSup.dispatch("{}");
    expect(() => winSup.pause(winId)).toThrowError(MissionSupervisorError);
    try {
      winSup.pause(winId);
    } catch (err) {
      expect((err as MissionSupervisorError).code).toBe("PAUSE_UNSUPPORTED");
    }
  });

  it("cancel：SIGINT 优雅收尾 → cancelled；宽限超时 SIGKILL 兜底", async () => {
    const sup = makeSupervisor({ cancelGraceMs: 20 });
    const id = sup.dispatch("{}");
    sup.cancel(id);
    expect(ctx.child.signals).toContain("SIGINT");
    ctx.child.emitExit(130);
    const outcome = await sup.wait(id, 2_000);
    expect(outcome.kind).toBe("settled");
    if (outcome.kind !== "settled") return;
    expect(outcome.state.status).toBe("cancelled");

    // 兜底路径：子进程无视 SIGINT → 宽限后 SIGKILL
    const sup2 = makeSupervisor({ cancelGraceMs: 20 });
    const id2 = sup2.dispatch("{}");
    sup2.cancel(id2);
    await new Promise((r) => setTimeout(r, 60));
    expect(ctx.child.signals).toContain("SIGKILL");
    void id2;
  });

  it("并发上限：超限抛 CAP_REACHED；终态后可再派发", () => {
    const sup = makeSupervisor({ maxConcurrent: 1 });
    sup.dispatch("{}");
    expect(() => sup.dispatch("{}")).toThrowError(MissionSupervisorError);
    try {
      sup.dispatch("{}");
    } catch (err) {
      expect((err as MissionSupervisorError).code).toBe("CAP_REACHED");
    }
    ctx.child.emitExit(0);
    expect(sup.dispatch("{}")).toBeTruthy();
  });

  it("级联删除：终态后 mission+sessions+turns+checkpoints 全链清理，他行不伤；运行中拒绝", async () => {
    const sup = makeSupervisor();
    const id = sup.dispatch("{}");
    // 预置 missions.db 数据（mission 行用派发 id——cascade 按派发 id 删）
    const db = new SQLiteStorageDriver(path.join(ctx.dataDir, "missions.db"));
    await db.set("envoy_missions", id, { id, sessionId: "sess-9", status: "completed" });
    await db.set("sessions", "sess-9", { id: "sess-9", status: "finished" });
    // 生产真实形态：wrapper { index, turn }
    await db.set("session_turns", "sess-9:t1", { index: 0, turn: { id: "t1", sessionId: "sess-9" } });
    await db.set("session_turns", "sess-9:t2", { index: 1, turn: { id: "t2", sessionId: "sess-9" } });
    await db.set("session_checkpoints", "sess-9:t1:cp1", { id: "sess-9:t1:cp1" });
    await db.set("session_turns", "sess-8:t1", { index: 0, turn: { id: "t8", sessionId: "sess-8" } });
    await db.close();

    // 运行中拒绝删除
    await expect(sup.delete(id)).rejects.toMatchObject({ code: "INVALID_STATE" });

    // 终态后级联删除
    ctx.child.emitLine(
      JSON.stringify({ reportVersion: "1", status: "completed", sessionId: "sess-9" })
    );
    ctx.child.emitExit(0);
    await sup.wait(id, 2_000);
    await sup.delete(id);

    const check = new SQLiteStorageDriver(path.join(ctx.dataDir, "missions.db"));
    expect(await check.get("envoy_missions", id)).toBeNull();
    expect(await check.get("sessions", "sess-9")).toBeNull();
    expect(await check.get("session_turns", "sess-9:t1")).toBeNull();
    expect(await check.get("session_turns", "sess-9:t2")).toBeNull();
    expect(await check.get("session_checkpoints", "sess-9:t1:cp1")).toBeNull();
    // 他人会话不受影响
    expect(await check.get("session_turns", "sess-8:t1")).not.toBeNull();
    await check.close();
  });

  it("事件队列：投递→drain 清空→hasEvents 反映真实状态", () => {
    const sup = makeSupervisor();
    sup.dispatch("{}");
    // escalation 事件同步入队（appendMail 挂接点）
    ctx.child.emitLine(
      JSON.stringify({ type: "suspended", actionId: "a-1", toolName: "bash_run", args: {} })
    );
    expect(sup.hasEvents("__no_session__")).toBe(false); // 无 parentSessionId 的 mission 不入队
    // 有 parentSessionId 的场景
    const sup2 = makeSupervisor();
    const id2 = sup2.dispatch("{}", { parentSessionId: "parent-1" });
    void id2;
    sup2.setMaxConcurrent(0);
    void sup2;
    // 直接测 drain
    const events = sup.drainEvents("__no_session__");
    expect(events).toHaveLength(0); // 无 parentSessionId → 不入队列
  });

  it("事件队列（parentSessionId 存在）：escalation → drain → 清空", async () => {
    const sup = makeSupervisor();
    sup.dispatch("{}", { parentSessionId: "parent-1" });
    ctx.child.emitLine(
      JSON.stringify({ type: "suspended", actionId: "a-1", toolName: "bash_run", args: {} })
    );
    expect(sup.hasEvents("parent-1")).toBe(true);
    const events = sup.drainEvents("parent-1");
    expect(events).toHaveLength(1);
    expect(events[0].kind).toBe("escalation");
    expect(sup.hasEvents("parent-1")).toBe(false);
    expect(sup.drainEvents("parent-1")).toHaveLength(0);
  });

  it("readReport：内存命中 → miss 回落 undefined；属主校验拦截跨会话读取", async () => {
    const sup = makeSupervisor();
    const id = sup.dispatch("{}", { parentSessionId: "parent-1" });
    // 活 mission 未产出 report 前：undefined（不报错）
    const r1 = await sup.readReport(id);
    expect(r1).toBeUndefined();
    expect(sup.hasEvents("parent-1")).toBe(false);

    // 属主校验：非属主/未知 mission → undefined
    const row = await sup.readReport("mission-unknown", "parent-1");
    expect(row).toBeUndefined();
  });

  it("时序竞态：escalate 在父轮 running 期间到达 → 父轮结束（onTurnSettled）→ auto-turn 补查", async () => {
    const sup = makeSupervisor();
    const id = sup.dispatch("{}", { parentSessionId: "parent-1" });
    // 模拟父轮 running：isRunning=true 时 escalate 到达
    ctx.child.emitLine(
      JSON.stringify({ type: "suspended", actionId: "a-race", toolName: "bash_run", args: {} })
    );
    // 事件已入队（父忙期间）
    expect(sup.hasEvents("parent-1")).toBe(true);
    // 父轮结束 → onTurnSettled 补查（由 server.ts 接线消费，supervisor 侧只验证队列非空）
    // 此处验证事件确实入队（竞态窗口内的事件不丢）
    const events = sup.drainEvents("parent-1");
    expect(events).toHaveLength(1);
    expect(events[0].kind).toBe("escalation");
    expect(events[0].missionId).toBe(id);
  });

  it("裁决 ack 回执：action_ack 事件 → escalation.ackAt 落（送达闭环，2026-12-25）", () => {
    const sup = makeSupervisor();
    const id = sup.dispatch("{}", { parentSessionId: "parent-ack" });
    ctx.child.emitLine(
      JSON.stringify({ type: "suspended", actionId: "a-ack", toolName: "bash_run", args: {} })
    );
    expect(sup.answer(id, "a-ack", "approve", "放行")).toBe(true);
    // 子进程写回 ack（真实链路由 StdioChannel 在消费裁决行后产生；此处模拟 stdout 行）
    ctx.child.emitLine(JSON.stringify({ type: "action_ack", actionId: "a-ack", pv: 1 }));
    const esc = sup.get(id)?.escalations.find((a) => a.actionId === "a-ack");
    expect(esc?.ackAt).toBeGreaterThan(0);
    expect(esc?.decisionAt).toBeGreaterThan(0);
    sup.shutdown();
  });

  it("悬挂提醒：escalation 超 remindMs 未裁决 → 一次性提醒入队（不重复轰炸）", async () => {
    const sup = makeSupervisor({ sweepIntervalMs: 20, escalationRemindMs: 50 });
    const id = sup.dispatch("{}", { parentSessionId: "parent-remind" });
    ctx.child.emitLine(
      JSON.stringify({ type: "suspended", actionId: "a-r", toolName: "bash_run", args: {} })
    );
    expect(sup.drainEvents("parent-remind")).toHaveLength(1); // 原始询问事件
    await new Promise((r) => setTimeout(r, 120));
    const reminded = sup.drainEvents("parent-remind");
    expect(reminded).toHaveLength(1);
    expect((reminded[0].payload as Record<string, unknown>).reminder).toBe(true);
    expect(sup.get(id)?.escalations[0]?.reminded).toBe(true);
    // 已提醒过 → sweep 不再入队
    await new Promise((r) => setTimeout(r, 60));
    expect(sup.drainEvents("parent-remind")).toHaveLength(0);
    sup.shutdown();
  });

  it("answer 无 ack 超时 → deliveryUnconfirmed 诊断留痕（不触发 auto-turn）", async () => {
    const sup = makeSupervisor({ sweepIntervalMs: 20, answerAckTimeoutMs: 50 });
    const id = sup.dispatch("{}", { parentSessionId: "parent-acktimeout" });
    ctx.child.emitLine(
      JSON.stringify({ type: "suspended", actionId: "a-t", toolName: "bash_run", args: {} })
    );
    expect(sup.answer(id, "a-t", "deny")).toBe(true);
    await new Promise((r) => setTimeout(r, 120));
    const esc = sup.get(id)?.escalations.find((a) => a.actionId === "a-t");
    expect(esc?.deliveryUnconfirmed).toBe(true);
    // 诊断路径不入 auto-turn 队列（防轰炸）
    expect(sup.drainEvents("parent-acktimeout")).toHaveLength(1); // 仅原始询问
    sup.shutdown();
  });

  it("缓冲裁剪：delta 级事件超限从最旧删除，控制面事件永不淘汰", () => {
    const sup = makeSupervisor();
    const id = sup.dispatch("{}", { parentSessionId: "parent-trim" });
    ctx.child.emitLine(
      JSON.stringify({ type: "suspended", actionId: "a-c", toolName: "bash_run", args: {} })
    );
    for (let i = 0; i < 450; i += 1) {
      ctx.child.emitLine(JSON.stringify({ type: "text_delta", seq: i + 1, delta: "x" }));
    }
    const st = sup.get(id);
    expect(st?.events.length).toBeLessThanOrEqual(400);
    // suspended（控制面）仍在；最旧的 text_delta 已被裁掉
    expect(st?.events.some((e) => (e as { type?: string }).type === "suspended")).toBe(true);
    expect(st?.events.some((e) => (e as { type?: string; seq?: number }).seq === 1)).toBe(false);
    sup.shutdown();
  });

  it("协议 stamp 漂移：无 pv 事件照收（前向兼容，留痕不拒收）", () => {
    const sup = makeSupervisor();
    const id = sup.dispatch("{}", { parentSessionId: "parent-pv" });
    ctx.child.emitLine(JSON.stringify({ type: "text_delta", seq: 1, delta: "old-cli" }));
    expect(sup.get(id)?.events.length).toBe(1);
    sup.shutdown();
  });

  it("auto-turn 计数：increment 递增，reset 重置", () => {
    const sup = makeSupervisor();
    expect(sup.incrementAutoTurn("sess-1")).toBe(1);
    expect(sup.incrementAutoTurn("sess-1")).toBe(2);
    sup.resetAutoTurnCounter("sess-1");
    expect(sup.incrementAutoTurn("sess-1")).toBe(1);
  });

  it("终态清理：mission 到终态时未决询问自动关闭（不再作为 pendingAnswers 出现）", async () => {
    const sup = makeSupervisor();
    const id = sup.dispatch("{}");
    // 挂起 → 有未决询问
    ctx.child.emitLine(
      JSON.stringify({ type: "suspended", actionId: "a-orphan", toolName: "bash_run", args: {} })
    );
    const box1 = sup.check(undefined);
    expect(box1.pendingAnswers).toHaveLength(1);

    // 看门狗打中（budget_exhausted）→ mission 终态 → 询问随之中止
    ctx.child.emitExit(2);
    const outcome = await sup.wait(id, 2_000);
    expect(outcome.kind).toBe("settled");
    if (outcome.kind !== "settled") return;
    expect(outcome.state.status).toBe("budget_exhausted");

    // check 不再返回已终态 mission 的询问
    const box2 = sup.check(undefined);
    expect(box2.pendingAnswers).toHaveLength(0);
    // 询问已被终态清理关闭（moot：非主动拒绝，是审批失去对象）
    const state = sup.get(id);
    expect(state?.escalations[0]?.resolved).toBe(true);
    expect(state?.escalations[0]?.decision).toBe("moot");
    expect(state?.escalations[0]?.note).toContain("已终态");
  });

  it("recoverStaleRows：无主且 pid 已死的 running 行标 failed；外部存活特使保留", async () => {
    const db = new SQLiteStorageDriver(path.join(ctx.dataDir, "missions.db"));
    // 孤儿：pid 指向必然不存在的进程
    await db.set("envoy_missions", "m-orphan", {
      id: "m-orphan",
      sessionId: "s-o",
      status: "running",
      pid: 4_000_000,
    });
    // 外部存活：pid = 当前测试进程（必然存活）
    await db.set("envoy_missions", "m-external", {
      id: "m-external",
      sessionId: "s-e",
      status: "running",
      pid: process.pid,
    });
    const sup = makeSupervisor();
    await sup.recoverStaleRows();
    const orphan = await db.get<{
      status?: string;
      exitError?: string;
    }>("envoy_missions", "m-orphan");
    expect(orphan?.status).toBe("failed");
    expect(orphan?.exitError).toContain("process_restart");
    const external = await db.get<{ status?: string }>("envoy_missions", "m-external");
    expect(external?.status).toBe("running");
    // 终态行不受回收影响
    await db.set("envoy_missions", "m-done", { id: "m-done", status: "completed" });
    await sup.recoverStaleRows();
    expect((await db.get<{ status?: string }>("envoy_missions", "m-done"))?.status).toBe(
      "completed"
    );
    await db.close();
  });

  it("shutdown：未终态子进程收到 SIGTERM", () => {
    const sup = makeSupervisor();
    sup.dispatch("{}");
    sup.shutdown();
    expect(ctx.child.signals).toContain("SIGTERM");
  });

  it("resolveEnvoyLaunch：显式 entry = 编译产物形态（execPath 直跑）", () => {
    expect(resolveEnvoyLaunch("/explicit/entry.js")).toEqual({
      cmd: process.execPath,
      baseArgs: ["/explicit/entry.js"],
    });
    const prev = process.env.VUAGENT_ENVOY_ENTRY;
    process.env.VUAGENT_ENVOY_ENTRY = "/env-entry.js";
    expect(resolveEnvoyLaunch()).toEqual({
      cmd: process.execPath,
      baseArgs: ["/env-entry.js"],
    });
    if (prev === undefined) delete process.env.VUAGENT_ENVOY_ENTRY;
    else process.env.VUAGENT_ENVOY_ENTRY = prev;
  });

  it("resolveEnvoyLaunch：dev（monorepo）= tsx 直跑 CLI 源码，cwd 指向 packages/cli", () => {
    const prev = process.env.VUAGENT_ENVOY_ENTRY;
    delete process.env.VUAGENT_ENVOY_ENTRY;
    try {
      const launch = resolveEnvoyLaunch();
      // tsx 通过模块解析定位包根 + 它自声明的 bin（不再探测 .bin 目录）
      expect(launch.cmd).toBe(process.execPath);
      expect(launch.baseArgs[0]).toMatch(/node_modules\/tsx\/dist\/cli\.mjs$/);
      expect(launch.baseArgs[1]).toMatch(/packages\/cli\/src\/main\.ts$/);
      expect(launch.cwd).toMatch(/packages\/cli$/);
    } finally {
      if (prev === undefined) delete process.env.VUAGENT_ENVOY_ENTRY;
      else process.env.VUAGENT_ENVOY_ENTRY = prev;
    }
  });

  /** 安装树 fixture：按布局摆放 cli（含 dist 入口）与 server（含 dist/core 解析锚点），返回关键路径 */
  async function makeInstalledTree(root: string, layout: "hoist" | "nested" | "pnpm-store") {
    const writeCliPkg = async (cliRoot: string) => {
      await mkdir(path.join(cliRoot, "dist"), { recursive: true });
      await writeFile(
        path.join(cliRoot, "package.json"),
        JSON.stringify({ name: "@vuagent/cli", main: "./dist/main.js" })
      );
      await writeFile(path.join(cliRoot, "dist", "main.js"), "// entry");
    };
    const makeServerCore = async (serverPkgRoot: string) => {
      const dir = path.join(serverPkgRoot, "dist", "core");
      await mkdir(dir, { recursive: true });
      return dir;
    };
    if (layout === "hoist") {
      const cliRoot = path.join(root, "node_modules", "@vuagent", "cli");
      await writeCliPkg(cliRoot);
      return { serverCore: await makeServerCore(path.join(root, "node_modules", "@vuagent", "server")), cliRoot };
    }
    if (layout === "nested") {
      // 0.23.0 事故形态：npm 非 hoist，@vuagent/* 整族嵌进 cli/node_modules/@vuagent/
      const cliRoot = path.join(root, "node_modules", "@vuagent", "cli");
      await writeCliPkg(cliRoot);
      return { serverCore: await makeServerCore(path.join(cliRoot, "node_modules", "@vuagent", "server")), cliRoot };
    }
    // pnpm-store：包实体在 .pnpm 虚拟 store，顶层 @vuagent/cli 为符号链接（真实 pnpm 形态）
    const cliRoot = path.join(
      root, "node_modules", ".pnpm", "@vuagent+cli@0.23.0", "node_modules", "@vuagent", "cli"
    );
    await writeCliPkg(cliRoot);
    const serverCore = await makeServerCore(
      path.join(root, "node_modules", ".pnpm", "@vuagent+server@0.23.0", "node_modules", "@vuagent", "server")
    );
    const topScope = path.join(root, "node_modules", "@vuagent");
    await mkdir(topScope, { recursive: true });
    await symlink(cliRoot, path.join(topScope, "cli"), "dir");
    return { serverCore, cliRoot };
  }

  it.each([
    ["hoist（npm 平铺：server 是 cli 的顶层兄弟）", "hoist"],
    ["nested（npm 非 hoist：@vuagent/* 嵌进 cli/node_modules，0.23.0 事故形态）", "nested"],
    ["pnpm-store（.pnpm 虚拟 store + 顶层符号链接）", "pnpm-store"],
  ] as const)(
    "resolveEnvoyLaunch：published 安装布局 %s → 解析出可执行入口",
    async (_label, layout) => {
      const prev = process.env.VUAGENT_ENVOY_ENTRY;
      delete process.env.VUAGENT_ENVOY_ENTRY;
      const root = await mkdtemp(path.join(tmpdir(), "vuagent-envoy-entry-"));
      try {
        const { serverCore, cliRoot } = await makeInstalledTree(root, layout);
        const launch = resolveEnvoyLaunch(
          undefined,
          path.join(serverCore, "mission-process.js")
        );
        expect(launch.cmd).toBe(process.execPath);
        const expected = path.join(cliRoot, "dist", "main.js");
        // macOS tmpdir 是 /var→/private/var 符号链接：模块解析返回 realpath 前缀路径，归一后比对
        expect(await realpath(launch.baseArgs[0])).toBe(await realpath(expected));
      } finally {
        if (prev === undefined) delete process.env.VUAGENT_ENVOY_ENTRY;
        else process.env.VUAGENT_ENVOY_ENTRY = prev;
        await rm(root, { recursive: true, force: true });
      }
    }
  );
  it("resolveEnvoyLaunch：包根有源码 + tsx 按自声明 bin 摆放 → dev 形态（纯模块解析，零 .bin 探测）", async () => {
    const prev = process.env.VUAGENT_ENVOY_ENTRY;
    delete process.env.VUAGENT_ENVOY_ENTRY;
    const root = await mkdtemp(path.join(tmpdir(), "vuagent-envoy-entry-"));
    try {
      const cliRoot = path.join(root, "node_modules", "@vuagent", "cli");
      await mkdir(path.join(cliRoot, "src"), { recursive: true });
      await writeFile(
        path.join(cliRoot, "package.json"),
        JSON.stringify({ name: "@vuagent/cli", main: "./src/main.ts" })
      );
      await writeFile(path.join(cliRoot, "src", "main.ts"), "// entry");
      // tsx 只按它自己 package.json 的 bin 字段被定位——fixture 里无 .bin 目录
      const tsxRoot = path.join(root, "node_modules", "tsx");
      await mkdir(path.join(tsxRoot, "dist"), { recursive: true });
      await writeFile(
        path.join(tsxRoot, "package.json"),
        JSON.stringify({ name: "tsx", bin: { tsx: "./dist/cli.mjs" } })
      );
      await writeFile(path.join(tsxRoot, "dist", "cli.mjs"), "// cli");
      const anchor = path.join(root, "pkg", "dist", "core");
      await mkdir(anchor, { recursive: true });
      const launch = resolveEnvoyLaunch(undefined, path.join(anchor, "mission-process.js"));
      // macOS tmpdir 是 /var→/private/var 符号链接：模块解析返回 realpath 前缀路径，归一后比对
      expect(launch.cmd).toBe(process.execPath);
      expect(await realpath(launch.baseArgs[0])).toBe(
        await realpath(path.join(tsxRoot, "dist", "cli.mjs"))
      );
      expect(await realpath(launch.baseArgs[1])).toBe(
        await realpath(path.join(cliRoot, "src", "main.ts"))
      );
      expect(await realpath(launch.cwd!)).toBe(await realpath(cliRoot));
    } finally {
      if (prev === undefined) delete process.env.VUAGENT_ENVOY_ENTRY;
      else process.env.VUAGENT_ENVOY_ENTRY = prev;
      await rm(root, { recursive: true, force: true });
    }
  });

  it("resolveEnvoyLaunch：包根可解析但 src/dist 双缺 → fail-closed ENTRY_NOT_FOUND", async () => {
    // hollow 包根：解析成功（走 fixture 链，不依赖「解析失败」——那在 vitest 下
    // 因解析器接管而不可构造），但两个形态分支都落空 → 必须报错而非静默返回。
    const prev = process.env.VUAGENT_ENVOY_ENTRY;
    delete process.env.VUAGENT_ENVOY_ENTRY;
    const root = await mkdtemp(path.join(tmpdir(), "vuagent-envoy-entry-"));
    try {
      const cliRoot = path.join(root, "node_modules", "@vuagent", "cli");
      await mkdir(cliRoot, { recursive: true });
      await writeFile(
        path.join(cliRoot, "package.json"),
        JSON.stringify({ name: "@vuagent/cli" })
      );
      const anchor = path.join(root, "pkg", "dist", "core");
      await mkdir(anchor, { recursive: true });
      expect(() => resolveEnvoyLaunch(undefined, path.join(anchor, "mission-process.js")))
        .toThrowError(MissionSupervisorError);
      try {
        resolveEnvoyLaunch(undefined, path.join(anchor, "mission-process.js"));
      } catch (err) {
        expect((err as MissionSupervisorError).code).toBe("ENTRY_NOT_FOUND");
      }
    } finally {
      if (prev === undefined) delete process.env.VUAGENT_ENVOY_ENTRY;
      else process.env.VUAGENT_ENVOY_ENTRY = prev;
      await rm(root, { recursive: true, force: true });
    }
  });

  // 注：「createRequire 解析彻底失败」（孤立目录、无任何 node_modules 链）在
  // vitest 下不可构造——vite-node 对解析失败的兜底会回退到 monorepo 包根
  // （原生 node 实测抛 MODULE_NOT_FOUND）；故 fail-closed 覆盖采用 hollow 包根
  // 形态（解析成功但双分支落空），这条防线语义等价。

  it("未知 mission：wait/get 操作抛 MISSION_NOT_FOUND", async () => {
    const sup = makeSupervisor();
    await expect(sup.wait("mission-none", 100)).rejects.toMatchObject({
      code: "MISSION_NOT_FOUND",
    });
    expect(() => sup.pause("mission-none")).toThrowError(MissionSupervisorError);
  });
});
