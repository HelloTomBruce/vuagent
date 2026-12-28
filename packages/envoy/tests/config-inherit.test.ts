import { describe, expect, it } from "vitest";
import {
  resolveEffectiveBudget,
  resolveInheritedNamespaces,
} from "../src/config-inherit.js";
import type { MissionBudget } from "../src/envelope.js";

const envelopeBudget: MissionBudget = {
  maxSteps: 40,
  maxRunTokens: 200_000,
  timeoutMs: 1_800_000,
  maxCostUsd: 1.0,
  escalationTimeoutMs: 0,
};

describe("resolveEffectiveBudget：预算 min-merge（envoy-design.md §8）", () => {
  it("配置全默认（0=无上限）→ envelope 值原样生效", () => {
    const execution = { maxSteps: 0, maxRunTokens: 0, turnTimeoutMs: 600_000 };
    expect(resolveEffectiveBudget(envelopeBudget, execution)).toEqual({
      maxSteps: 40,
      maxRunTokens: 200_000,
      timeoutMs: 600_000,
      maxCostUsd: 1.0,
      escalationTimeoutMs: 0,
    });
  });

  it.each([
    [
      "配置更紧 → 取配置",
      { maxSteps: 10, maxRunTokens: 50_000, turnTimeoutMs: 120_000 },
      { maxSteps: 10, maxRunTokens: 50_000, timeoutMs: 120_000 },
    ],
    [
      "配置更松 → 取 envelope（mission 只能收紧不能放宽）",
      { maxSteps: 99, maxRunTokens: 999_999, turnTimeoutMs: 9_999_999 },
      { maxSteps: 40, maxRunTokens: 200_000, timeoutMs: 1_800_000 },
    ],
    [
      "部分配置 → 仅配置项参与 merge",
      { maxSteps: 25 },
      { maxSteps: 25, maxRunTokens: 200_000, timeoutMs: 1_800_000 },
    ],
    [
      "负数/非法配置视为未配置",
      { maxSteps: -5, maxRunTokens: Number.NaN, turnTimeoutMs: "bogus" },
      { maxSteps: 40, maxRunTokens: 200_000, timeoutMs: 1_800_000 },
    ],
  ])("%s", (_name, execution, expected) => {
    expect(resolveEffectiveBudget(envelopeBudget, execution)).toEqual({
      ...expected,
      maxCostUsd: 1.0,
      escalationTimeoutMs: 0,
    });
  });

  it("maxRunTokens envelope 未传 → 走设置链（2026-12-24 语义定案）", () => {
    const partial = { maxSteps: 40, timeoutMs: 1_800_000, maxCostUsd: 1.0 };
    // 设置有限值 → 生效
    expect(
      resolveEffectiveBudget(partial as never, { maxRunTokens: 50_000 }).maxRunTokens
    ).toBe(50_000);
    // 设置 0 = 不限 → 0
    expect(resolveEffectiveBudget(partial as never, { maxRunTokens: 0 }).maxRunTokens).toBe(0);
    // 设置缺失 → 0（不限）
    expect(resolveEffectiveBudget(partial as never, {}).maxRunTokens).toBe(0);
    // envelope 显式传入 → 仍与设置 min-merge（只能收紧）
    expect(
      resolveEffectiveBudget(
        { ...partial, maxRunTokens: 20_000 },
        { maxRunTokens: 50_000 }
      ).maxRunTokens
    ).toBe(20_000);
  });

  it("maxCostUsd 无配置对应项：envelope 硬闸唯一（finops 窗口是 P0 分库口径的交互面护栏）", () => {
    const result = resolveEffectiveBudget(envelopeBudget, { windowUsdLimit: 100 });
    expect(result.maxCostUsd).toBe(1.0);
  });

  it("execution 命名空间缺失（null）→ envelope 原样", () => {
    expect(resolveEffectiveBudget(envelopeBudget, null)).toEqual({
      maxSteps: 40,
      maxRunTokens: 200_000,
      timeoutMs: 1_800_000,
      maxCostUsd: 1.0,
      escalationTimeoutMs: 0,
    });
  });
});

describe("resolveInheritedNamespaces：配置中心同链解析（真实主库链路）", () => {
  it("存储覆盖 → 同链生效值（含默认填充与 envLock 链位），五命名空间齐备", async () => {
    const { mkdtemp, rm } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const path = await import("node:path");
    const { SQLiteStorageDriver, HarnessConfigRepository, ConfigResolver } = await import("@vuagent/server");

    const dir = await mkdtemp(path.join(tmpdir(), "envoy-cfg-"));
    const db = new SQLiteStorageDriver(path.join(dir, "harness.db"));
    try {
      const repo = new HarnessConfigRepository(db);
      await repo.patchNamespace("execution", { maxSteps: 10 });
      const inherited = await resolveInheritedNamespaces(new ConfigResolver(repo));

      expect(Object.keys(inherited).sort()).toEqual([
        "execution",
        "finops",
        "prompt",
        "security",
        "tools",
      ]);
      // 存储覆盖生效
      expect(inherited.execution.maxSteps).toBe(10);
      // 未覆盖字段按 schema 默认填充（读路径宽容口径）
      expect(inherited.execution.approvalTimeoutMs).toBe(180_000);
      expect(inherited.execution.contextBudgetRatio).toBe(0.85);
      // 安全地板命名空间原样继承（收紧发生在 policy/tools.deny 合并处，非此处）
      expect(inherited.security).toHaveProperty("defaultPermissionMode");
    } finally {
      db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
