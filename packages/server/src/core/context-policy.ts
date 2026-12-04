import { resolveEffectiveBudgetRatio } from "./context-handle.js";

/**
 * 上下文策略解析（execution 命名空间的「上下文」子集）——**唯一事实源**。
 *
 * 为什么单独成模块：这些值同时决定
 * ① 引擎行为（是否滑窗/归档、预算水位、finish_task 可见性）；
 * ② 审视面展示（窗口容量、预算条、模式徽标、工具可见集）。
 * 两处各写一遍钳制与兜底，改一处忘另一处 → 界面上的预算条和真实预算静默不一致。
 * 这是本仓库最不能有的错：**用户靠这个界面判断「还会不会被压缩」**。
 *
 * 口径说明（与既有行为逐字节一致，勿在调用点二次钳制）：
 * - `finishTaskMode`：只有显式 "enforced" 才开，其余一律 off；
 * - `managementMode`：未知值安全回落 hybrid（与 schema 默认一致）；
 * - `hybridRatio`：钳制 [0.85, 0.99]，非数回落 0.95；
 * - `budgetRatio`：engine 侧历史口径是「直接取配置值」，此处补 0.85 兜底
 *   （schema 声明了默认值，生产路径不会命中兜底；兜底只防测试/坏配置把预算算成 NaN）。
 */

export interface ContextPolicy {
  /** 显式终态协议：off（工具对模型不可见）/ enforced（finish_task + 交付断言） */
  finishTaskMode: "off" | "enforced";
  /** 上下文自管模式：harness（框架滑窗）/ hybrid / model */
  managementMode: "harness" | "hybrid" | "model";
  /** execution.contextBudgetRatio（默认 0.85） */
  budgetRatio: number;
  /** execution.contextHybridCompactRatio（插值 0.85–0.99，默认 0.95） */
  hybridRatio: number;
  /** 生效预算比例：harness 用 budgetRatio，hybrid/model 用 hybridRatio */
  effectiveBudgetRatio: number;
}

export function resolveContextPolicy(execCfg: Record<string, unknown>): ContextPolicy {
  const finishTaskMode: ContextPolicy["finishTaskMode"] =
    (execCfg.finishTaskMode as string) === "enforced" ? "enforced" : "off";

  const modeRaw = execCfg.contextManagementMode as string;
  const managementMode: ContextPolicy["managementMode"] =
    modeRaw === "model" || modeRaw === "harness" ? modeRaw : "hybrid";

  const hybridRaw = Number(execCfg.contextHybridCompactRatio);
  const hybridRatio = Number.isFinite(hybridRaw)
    ? Math.min(0.99, Math.max(0.85, hybridRaw))
    : 0.95;

  const budgetRaw = Number(execCfg.contextBudgetRatio);
  const budgetRatio = Number.isFinite(budgetRaw) ? budgetRaw : 0.85;

  return {
    finishTaskMode,
    managementMode,
    budgetRatio,
    hybridRatio,
    effectiveBudgetRatio: resolveEffectiveBudgetRatio({
      mode: managementMode,
      contextBudgetRatio: budgetRatio,
      hybridCompactRatio: hybridRatio,
    }),
  };
}
