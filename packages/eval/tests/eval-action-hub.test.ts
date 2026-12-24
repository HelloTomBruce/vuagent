import { describe, expect, it } from "vitest";
import { ActionHub, createHarnessServer, MemoryStorageDriver } from "@vuagent/server";
import { EvalAutoApproveHub } from "../src/eval-action-hub.js";

/**
 * EvalAutoApproveHub（TASK-101，agent-evals-p0-design.md §4）：
 * - waitForAction 立即自动批准（approved + note "policy:auto:eval-auto-all" 留痕（策略审计派生））；
 * - 挂起生命周期与生产一致：决策后 pending 清空、重复决策返回 false；
 * - autoApprovals 计数；
 * - 注入 createHarnessServer 被原样采用（引用位）——经生产守卫链的挂起→自动批准
 *   e2e 由 server 包 action-hub-injection.test.ts 覆盖 + TASK-102 管道自测覆盖。
 */
describe("EvalAutoApproveHub（TASK-101）", () => {
  it("waitForAction 立即自动批准：approved + note 留痕 + 计数", async () => {
    const hub = new EvalAutoApproveHub();
    const response = await hub.waitForAction("a1", {
      toolName: "bash_run",
      args: { command: "echo hi" },
      timeoutMs: 180_000,
    });
    expect(response.approved).toBe(true);
    expect(response.note).toBe("policy:auto:eval-auto-all");
    expect(hub.autoApprovals).toBe(1);
    // 决策已落：pending 已清（生命周期与生产一致）；重复决策拒绝
    expect(hub.hasPending("a1")).toBe(false);
    expect(hub.resolveAction("a1", { approved: true })).toBe(false);
  });

  it("多次挂起计数累加", async () => {
    const hub = new EvalAutoApproveHub();
    await hub.waitForAction("a1", { toolName: "bash_run", args: {}, timeoutMs: 1000 });
    await hub.waitForAction("a2", { toolName: "bash_run", args: {}, timeoutMs: 1000 });
    expect(hub.autoApprovals).toBe(2);
  });

  it("注入 createHarnessServer 被原样采用（引用位；缺省自建）", () => {
    const hub = new EvalAutoApproveHub();
    const harness = createHarnessServer({
      storageDriver: new MemoryStorageDriver(),
      actionHub: hub,
    });
    expect(harness.actionHub).toBe(hub);
    expect(harness.actionHub).toBeInstanceOf(EvalAutoApproveHub);
    harness.close();

    const plain = createHarnessServer({ storageDriver: new MemoryStorageDriver() });
    expect(plain.actionHub).not.toBe(hub);
    expect(plain.actionHub).toBeInstanceOf(ActionHub);
    plain.close();
  });
});
