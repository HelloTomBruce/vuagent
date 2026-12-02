/**
 * ServerOptions.actionHub 注入位（TASK-101，agent-evals-p0-design.md §4）：
 * - 引用断言：注入实例被 createHarnessServer 原样采用（harness.actionHub === 注入）；
 * - 行为断言：review 权限下 bash_run 触发 HITL 挂起时，pending 落在**注入实例**
 *   （程序化 startOrAttachTurn 走生产同款 hub→loop→守卫链路径——评测 runner 同款用法）；
 * - 对照：缺省不注入时自建新实例（!== 注入实例）。
 * 评测语义（EvalAutoApproveHub 自动批准）在 @vuagent/eval 包测试覆盖。
 */
import { describe, expect, it } from "vitest";
import { createHarnessServer } from "../src/server.js";
import { ActionHub } from "../src/core/action-hub.js";
import { MemoryStorageDriver } from "../src/storage/drivers/memory.driver.js";
import { MockDriver } from "./helpers/mock-driver.js";
import type { HarnessStreamEvent } from "../src/core/types.js";

function makeHarness(actionHub?: ActionHub) {
  const mock = new MockDriver();
  const harness = createHarnessServer({
    storageDriver: new MemoryStorageDriver(),
    actionHub,
    modelDriver: mock,
  });
  return { harness, mock };
}

async function seed(harness: ReturnType<typeof makeHarness>["harness"]) {
  await harness.settingsRepo.createProfile({
    id: "test-model",
    name: "Test Model",
    provider: "openai",
    model: "test-mock-model",
    isDefault: true,
  });
  const ws = await harness.workspaceRepo.create({
    name: "w",
    rootPath: process.cwd(),
    permission: "read-write",
  });
  const session = await harness.sessionRepo.create({ workspaceId: ws.id });
  return { ws, session };
}

function turn(harness: ReturnType<typeof makeHarness>["harness"], wsId: string, sessId: string, prompt: string) {
  const events: HarnessStreamEvent[] = [];
  const done = harness.executionHub
    .startOrAttachTurn(
      { sessionId: sessId, workspaceId: wsId, prompt, permission: "review" },
      (ev) => {
        if (ev !== "[DONE]") events.push(ev);
      }
    )
    .then(({ unsubscribe }) => {
      void unsubscribe;
    });
  return { events, done };
}

function waitFor(events: HarnessStreamEvent[], type: string, timeoutMs = 3_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const timer = setInterval(() => {
      if (events.some((e) => (e as { type?: string }).type === type)) {
        clearInterval(timer);
        resolve();
      } else if (Date.now() - started > timeoutMs) {
        clearInterval(timer);
        reject(new Error(`等待事件 ${type} 超时（已收: ${events.map((e) => (e as { type?: string }).type).join(",")}）`));
      }
    }, 25);
  });
}

describe("ServerOptions.actionHub 注入位（TASK-101）", () => {
  it("引用断言：注入实例被原样采用；缺省自建新实例", () => {
    const injected = new ActionHub();
    const a = makeHarness(injected);
    expect(a.harness.actionHub).toBe(injected);

    const b = makeHarness();
    expect(b.harness.actionHub).not.toBe(injected);
    expect(b.harness.actionHub).toBeInstanceOf(ActionHub);
  });

  it("行为断言：bash_run 挂起的 pending 落在注入实例（startOrAttachTurn 生产路径）", async () => {
    const injected = new ActionHub();
    const { harness, mock } = makeHarness(injected);
    const { ws, session } = await seed(harness);

    mock.setScript({
      steps: [
        [{ type: "tool_call", id: "c1", name: "bash_run", arguments: { command: "echo hi" } }],
        [{ type: "text", text: "完成" }],
      ],
    });

    const { events } = turn(harness, ws.id, session.id, "帮我跑 echo hi");
    await waitFor(events, "suspended");

    // 挂起落在注入实例：suspended 事件携带 actionId，注入 hub 可见且可决策
    const suspended = events.find((e) => (e as { type?: string }).type === "suspended") as unknown as {
      actionId: string;
    };
    expect(injected.hasPending(suspended.actionId)).toBe(true);

    // 经注入实例决策 → 轮次继续直至完成
    expect(injected.resolveAction(suspended.actionId, { approved: true, note: "test" })).toBe(true);
    await waitFor(events, "turn_end");
    await harness.executionHub.waitForDrain(session.id);
    expect(injected.hasPending(suspended.actionId)).toBe(false);
    await harness.close();
  });
});
