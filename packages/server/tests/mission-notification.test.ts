import { mkdtemp, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createHarnessServer, SQLiteStorageDriver } from "../src/index.js";
import {
  formatMissionEventLines,
  missionNotificationPrompt,
} from "../src/core/mission-notify.js";
import { MockDriver } from "./helpers/mock-driver.js";

/**
 * 特使事件模型侧通信（2026-12-25 拍板精简：通知不做面向人的渲染面）——
 * - supervisor 事件队列原始行 → prose 行（mission-notify 纯函数，语义与断裂3 前逐字节一致）
 * - startOrAttachTurn 生产路径：auto-turn prompt 直进模型上下文并落 TurnEntity.prompt；
 *   流上无 mission_notification 事件（结构化通知链已删）；turn_start 不携带 source
 */

describe("mission-notify 模型侧行文案", () => {
  it("escalation：询问行（语义与断裂3 前逐字节一致）", () => {
    const lines = formatMissionEventLines([
      { seq: 1, missionId: "m-1", kind: "escalation", payload: { tool: "bash_run", summary: 'bash_run command="rm -rf /"' }, at: 1 },
    ]);
    expect(lines).toEqual([
      '- 特使 m-1 有询问待裁决：bash_run command="rm -rf /"（用 answer_mission 裁决）',
    ]);
  });

  it("settled completed：标签/摘要/产物行", () => {
    const lines = formatMissionEventLines([
      {
        missionId: "m-2",
        kind: "settled",
        payload: {
          status: "completed",
          summary: "修复了登录竞态",
          artifacts: [{ path: "/tmp/fix.patch" }],
        },
      },
    ]);
    expect(lines).toEqual([
      "- 特使 m-2 已完成：修复了登录竞态；产物：/tmp/fix.patch",
    ]);
  });

  it("settled failed：429 限流 → resumeOf 行动提示；其余失败附错误摘要", () => {
    const lines = formatMissionEventLines([
      {
        missionId: "m-3",
        kind: "settled",
        payload: {
          status: "failed",
          summary: "迁移未完成",
          error: { code: "MODEL_RATE_LIMIT", message: "HTTP 429 rate limited" },
        },
      },
      {
        missionId: "m-3b",
        kind: "settled",
        payload: { status: "failed", summary: "x", error: { message: "boom" } },
      },
    ]);
    expect(lines[0]).toContain(
      "（模型限流/限额——可用 resumeOf 换 modelProfileId 续跑，已完成工作不重做）"
    );
    expect(lines[1]).toContain("（错误：boom）");
  });

  it("paused / 未知 kind / prompt 头措辞；空产物/无摘要行不炸", () => {
    const lines = formatMissionEventLines([
      { missionId: "m-5", kind: "paused" },
      { missionId: "m-6", kind: "mystery" },
      { missionId: "m-4", kind: "settled" },
    ]);
    expect(lines[0]).toBe("- 特使 m-5 状态变更：paused");
    expect(lines[1]).toBe("- 特使 m-6 状态变更：mystery");
    // 无 status 的 settled：label 兜底为空串（与断裂3 前行为一致）
    expect(lines[2]).toBe("- 特使 m-4 ：（无摘要）");
    const prompt = missionNotificationPrompt(["- 行"]);
    expect(prompt).toContain("[系统：特使事件通知]");
    expect(prompt).toContain("answer_mission");
  });
});

describe("auto-turn 通信生产链路（startOrAttachTurn）", () => {
  it("auto-turn prompt 直进模型上下文并落 TurnEntity.prompt；流上无 mission_notification；turn_start 无 source", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "mission-notify-"));
    const workspace = path.join(root, "repo");
    await mkdir(workspace, { recursive: true });
    const dbPath = path.join(root, "harness.db");

    const driver = new MockDriver({
      steps: [
        [
          { type: "text", text: "已收到特使完成通知并确认" },
          { type: "tool_call", id: "c1", name: "finish_task", arguments: { summary: "事件处理完毕" } },
        ],
      ],
    });

    const harness = createHarnessServer({
      dbPath,
      storageDriver: new SQLiteStorageDriver(dbPath),
      modelDriver: driver,
    });

    const ws = await harness.workspaceRepo.create({
      name: "mission-notify",
      rootPath: workspace,
      permission: "read-write",
    });
    const session = await harness.sessionRepo.create({
      workspaceId: ws.id,
      title: "mission notification",
    });

    const prompt = missionNotificationPrompt([
      "- 特使 mission-1 已完成：修复了登录竞态；产物：/tmp/fix.patch",
    ]);

    const events: unknown[] = [];
    const turnPromise = harness.executionHub.startOrAttachTurn(
      { sessionId: session.id, workspaceId: ws.id, prompt },
      (ev) => {
        if (ev !== "[DONE]") events.push(ev);
      }
    );
    await turnPromise;
    await harness.executionHub.waitForDrain(session.id, 5_000).catch(() => {});

    // ① 流上不存在 mission_notification 事件（结构化通知链已删，prompt 是唯一通信载体）
    expect(
      events.some((e) => (e as { type?: string }).type === "mission_notification")
    ).toBe(false);

    // ② turn_start 正常下发且不携带 source（断裂3：source 字段链删除）
    const startIdx = events.findIndex((e) => (e as { type?: string }).type === "turn_start");
    expect(startIdx).toBeGreaterThanOrEqual(0);
    const turnStart = events[startIdx] as Record<string, unknown>;
    expect("source" in turnStart).toBe(false);

    // ③ TurnEntity.prompt 保留（模型历史不受 UI 跳过影响），无 notifications 字段
    const after = await harness.sessionRepo.get(session.id);
    const lastTurn = after?.turns[after.turns.length - 1];
    expect(lastTurn?.prompt).toContain("特使事件通知");
    expect(lastTurn?.prompt).toContain("修复了登录竞态");
    expect("notifications" in (lastTurn ?? {})).toBe(false);
    expect(lastTurn?.status).toBe("done");

    await harness.close();
    await rm(root, { recursive: true, force: true });
  }, 30_000);

  // ── 预算软着陆文案（budget-softlanding-design §8）─────────────────────────

  it("escalation budget_request：usage 明细 + approve/deny 二选一行动指引", () => {
    const lines = formatMissionEventLines([
      {
        seq: 9,
        missionId: "m-b1",
        kind: "escalation",
        payload: {
          tool: "budget_request",
          args: {
            steps: { used: 24, limit: 30 },
            runTokens: { used: 120_000, limit: 150_000 },
            costUsd: { used: 1.6, limit: 2 },
          },
        },
        at: 1,
      },
    ]);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("特使 m-b1 有预算询问待裁决");
    expect(lines[0]).toContain("已用 24/30 步");
    expect(lines[0]).toContain("tokens 120000/150000");
    expect(lines[0]).toContain("$1.60/$2.00");
    expect(lines[0]).toContain("approve 并携带 budget");
    expect(lines[0]).toContain("deny");
  });

  it("escalation budget_request：{usage} 包裹形态同样渲染", () => {
    const lines = formatMissionEventLines([
      {
        seq: 10,
        missionId: "m-b1b",
        kind: "escalation",
        payload: {
          tool: "budget_request",
          args: { usage: { steps: { used: 24, limit: 30 } } },
        },
        at: 1,
      },
    ]);
    expect(lines[0]).toContain("已用 24/30 步");
  });

  it("settled budget_exhausted：兜底行动指引（resumeOf + get_mission_report）", () => {
    const lines = formatMissionEventLines([
      { missionId: "m-b2", kind: "settled", payload: { status: "budget_exhausted" } },
    ]);
    expect(lines[0]).toContain("预算耗尽");
    expect(lines[0]).toContain("resumeOf");
    expect(lines[0]).toContain("get_mission_report");
  });

  it("settled budget_exhausted 带限流错误：限流提示优先（不叠加预算兜底）", () => {
    const lines = formatMissionEventLines([
      {
        missionId: "m-b3",
        kind: "settled",
        payload: {
          status: "budget_exhausted",
          error: { code: "MODEL_RATE_LIMIT", message: "HTTP 429 rate limited" },
        },
      },
    ]);
    expect(lines[0]).toContain("resumeOf 换 modelProfileId");
    expect(lines[0]).not.toContain("get_mission_report");
  });
});
