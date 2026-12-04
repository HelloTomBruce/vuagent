/**
 * 上下文策略解析（core/context-policy）：默认值 / 钳制 / 模式分派集中在一处。
 *
 * 这个模块存在的唯一理由是「预算与模式判定只能有一份」——它被 agent-loop（引擎行为）
 * 与审视面（界面展示）同时消费。测试钉住的是**契约数值**，不是实现细节：
 * 改动这些默认值等于改变「什么时候开始压缩」，必须是有意的。
 */
import { describe, it, expect } from "vitest";
import { resolveContextPolicy } from "../src/core/context-policy.js";

describe("resolveContextPolicy", () => {
  it("空配置：off + hybrid + 0.85 预算 + 0.95 滑窗水位", () => {
    const policy = resolveContextPolicy({});
    expect(policy.finishTaskMode).toBe("off");
    expect(policy.managementMode).toBe("hybrid");
    expect(policy.budgetRatio).toBe(0.85);
    expect(policy.hybridRatio).toBe(0.95);
    // hybrid 下生效预算取滑窗水位（不是 budgetRatio）
    expect(policy.effectiveBudgetRatio).toBe(0.95);
  });

  it("harness 模式：生效预算回落 contextBudgetRatio", () => {
    const policy = resolveContextPolicy({
      contextManagementMode: "harness",
      contextBudgetRatio: 0.8,
      contextHybridCompactRatio: 0.9,
    });
    expect(policy.managementMode).toBe("harness");
    expect(policy.budgetRatio).toBe(0.8);
    expect(policy.effectiveBudgetRatio).toBe(0.8);
  });

  it("滑窗水位越界钳制到 [0.85, 0.99]（防止配置把预算压到不可用）", () => {
    expect(resolveContextPolicy({ contextHybridCompactRatio: 0.1 }).hybridRatio).toBe(0.85);
    expect(resolveContextPolicy({ contextHybridCompactRatio: 5 }).hybridRatio).toBe(0.99);
    // 非数值回落默认
    expect(resolveContextPolicy({ contextHybridCompactRatio: "bogus" }).hybridRatio).toBe(0.95);
  });

  it("未知自管模式安全回落 hybrid；finish_task 仅显式 enforced 才开", () => {
    const policy = resolveContextPolicy({
      contextManagementMode: "whatever",
      finishTaskMode: "ENFORCED",
    });
    expect(policy.managementMode).toBe("hybrid");
    expect(policy.finishTaskMode).toBe("off"); // 大小写不符即视为 off（与既有行为一致）
    expect(resolveContextPolicy({ finishTaskMode: "enforced" }).finishTaskMode).toBe("enforced");
  });
});
