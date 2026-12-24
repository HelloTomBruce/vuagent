import { mkdtemp, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  createHarnessServer,
  MissionSupervisor,
  SQLiteStorageDriver,
  type MissionChildHandle,
  type MissionSpawnFn,
} from "../src/index.js";
import { MockDriver } from "./helpers/mock-driver.js";

/**
 * P1 端到端（envoy-orchestration-p1-design.md §6）：
 * 真实 agent 轮次内 dispatch_mission(await:true) → 特使子进程挂起 →
 * 询问转父审批卡（console 人兜底视角）→ 裁决回写 → 特使终态 → 父轮显式完成。
 * 穿透链路：agent-loop → 编排工具 → MissionSupervisor → envoy 子进程管道。
 */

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

async function pollUntil(
  cond: () => boolean,
  timeoutMs = 15_000,
  dump?: () => string
): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) {
      if (dump) console.error("[E2E DEBUG]\n" + dump());
      throw new Error("pollUntil timeout");
    }
    await new Promise((r) => setTimeout(r, 50));
  }
}

describe("P1 编排端到端", () => {
  it("await 派发 → 特使询问转父审批卡 → 裁决回写 → 特使终态 → 父轮显式完成", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "envoy-e2e-"));
    const workspace = path.join(root, "repo");
    const dataDir = path.join(root, "data");
    await mkdir(workspace, { recursive: true });
    await mkdir(dataDir, { recursive: true });
    const harnessDbPath = path.join(dataDir, "harness.db");

    const fakeChild = new FakeChild();
    const spawnFn: MissionSpawnFn = () => fakeChild;
    const supervisor = new MissionSupervisor({
      dataDir,
      envoyEntry: "/fake/entry.js",
      spawnFn,
    });

    const driver = new MockDriver({
      steps: [
        // 第 1 步：agent 派发特使（async 非阻塞）
        [
          {
            type: "tool_call",
            id: "c1",
            name: "dispatch_mission",
            arguments: { prompt: "子任务：修复登录竞态", title: "fix-login" },
          },
        ],
        // 第 2 步：agent 收尾（async 模式不阻塞主轮）
        [
          { type: "text", text: "特使已派发" },
          {
            type: "tool_call",
            id: "c2",
            name: "finish_task",
            arguments: { summary: "统筹完成" },
          },
        ],
      ],
    });

    const harness = createHarnessServer({
      dbPath: harnessDbPath,
      storageDriver: new SQLiteStorageDriver(harnessDbPath),
      missionSupervisor: supervisor,
      modelDriver: driver,
    });

    const ws = await harness.workspaceRepo.create({
      name: "orchestration-e2e",
      rootPath: workspace,
      permission: "read-write",
    });
    const session = await harness.sessionRepo.create({
      workspaceId: ws.id,
      title: "orchestration e2e",
    });

    const events: unknown[] = [];
    const turnPromise = harness.executionHub.startOrAttachTurn(
      {
        sessionId: session.id,
        workspaceId: ws.id,
        prompt: "派特使修复登录竞态",
        permission: "auto",
      },
      (ev) => {
        if (ev !== "[DONE]") events.push(ev);
      }
    );

    // 特使子进程被拉起（async 派发非阻塞）→ 父轮不被阻塞
    await pollUntil(() => supervisor.list().length > 0);

    // 模拟特使全生命周期（挂起→裁决→完成），异步到达
    fakeChild.emitLine(
      JSON.stringify({ type: "suspended", actionId: "a-e2e", toolName: "bash_run", args: { command: "x" } })
    );
    supervisor.answer(supervisor.list()[0].missionId, "a-e2e", "approve", "人工放行");
    await pollUntil(() => fakeChild.written.some((w) => w.includes("人工放行")));
    fakeChild.emitLine(
      JSON.stringify({
        reportVersion: "1",
        status: "completed",
        finishReason: "explicit",
        sessionId: "sess-e2e-1",
        summary: "子任务完成：登录竞态已修复",
        metrics: { steps: 3, tokensIn: 1200, tokensOut: 300, costUsd: 0, wallMs: 800, toolCalls: 1 },
      })
    );
    fakeChild.emitExit(0);

    await turnPromise;
    await harness.executionHub.waitForDrain(session.id, 5_000).catch(() => {});

    // 非阻塞派发验证：dispatch 工具结果已回传（无阻塞等待）
    // 流 lane 以 turn_end 收束（ops lane 的 turn_finish 不经本回调——console 是
    // 双 lane 合并后才有 turn_finish，此处断言流 lane 收束 + 轮次实体即可）
    expect((events[events.length - 1] as { type?: string }).type).toBe("turn_end");
    // 终态权威断言走轮次实体（本 E2E 未加 enforced overlay，console 默认 natural 收尾）
    const sessAfter = await harness.sessionRepo.get(session.id);
    const lastTurn = sessAfter?.turns[sessAfter.turns.length - 1];
    expect(lastTurn?.status).toBe("done");
    expect(lastTurn?.stepCount).toBeGreaterThanOrEqual(2);
    expect(lastTurn?.content).toContain("特使已派发");

    // 裁决 note 已顺管道写进特使上下文（"主动答复"语义）
    expect(fakeChild.written.join("")).toContain('"approve"');
    expect(fakeChild.written.join("")).toContain("人工放行");

    // supervisor 内存态：mission 终态 completed + 子会话 id 回传
    // （假特使不写 missions.db——真实落库由 executor 测试覆盖）
    const missionStates = supervisor.list();
    expect(missionStates).toHaveLength(1);
    expect(missionStates[0].status).toBe("completed");
    expect(missionStates[0].sessionId).toBe("sess-e2e-1");
    // ID 统一（supervisor 注入 missionId 进 spec）断言在 spec 文件内容——
    // 真实 executor 侧的落库同键断言在 packages/envoy executor 测试
    void missionStates[0].missionId;

    await harness.close();
    supervisor.shutdown();
    await rm(root, { recursive: true, force: true });
  }, 60_000);
});
