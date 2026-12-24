import { PolicyActionHub, type PolicySpec } from "@vuagent/envoy";
import { parseEnvelope, type MissionEnvelope } from "@vuagent/envoy";
import type { ActionPersistStore, ActionResponse } from "@vuagent/server";
import type { Scenario } from "./schema.js";

/**
 * 评测批准/契约桥（TASK-156 自举，agent-evals × envoy-design.md §9）：
 *
 * - EvalAutoApproveHub 改为 PolicyActionHub 子类——eval 的「全自动批准」不再
 *   是特殊 hub，而是策略 DSL 的合法表达（tools:["*"] 通配 + default deny）。
 *   与 eval runner 的注入位、autoApprovals verdict 字段完全兼容。
 * - scenarioToEnvelope：场景 → Mission Envelope 编译 + 解析回环——eval 套件是
 *   envelope 契约的第一个消费者，schema 漂移在评测时即刻暴露（自举验收）。
 */

/** 全自动批准策略：通配 auto 规则 + default deny（与旧 EvalAutoApproveHub 语义等价） */
export const EVAL_AUTO_POLICY: PolicySpec = {
  default: "deny",
  rules: [{ id: "eval-auto-all", tools: ["*"], decision: "auto" }],
  escalation: { onTimeout: "deny" },
};

export class EvalAutoApproveHub extends PolicyActionHub {
  constructor(persist?: ActionPersistStore) {
    // 构造注入固定策略（调用方 `new EvalAutoApproveHub()` 形状不变）
    super({ policy: EVAL_AUTO_POLICY }, persist);
  }

  /** 本次进程内自动批准次数（审批频率本身是行为信号，进报告）——由策略审计派生 */
  get autoApprovals(): number {
    return this.policyDecisions.filter((d) => d.decision === "auto").length;
  }

  /** 兼容旧子类覆写点：无额外行为，仅保留调用形状 */
  override waitForAction(
    actionId: string,
    metadata: Parameters<PolicyActionHub["waitForAction"]>[1]
  ): Promise<ActionResponse> {
    return super.waitForAction(actionId, metadata);
  }
}

/**
 * 场景 → Mission Envelope 编译（budget 三项映射 + 全自动批准策略）。
 * 解析回环失败 = envelope 契约漂移，直接抛出（评测管道立刻红灯，不让坏套件跑出
 * 「看起来像报告的东西」——与 schema.ts 的受控资产口径一致）。
 */
export function scenarioToEnvelope(scenario: Scenario, workspace: string): MissionEnvelope {
  const compiled = {
    specVersion: "1",
    mission: {
      prompt: scenario.prompt,
      workspace,
      title: scenario.id,
      budget: {
        maxSteps: scenario.budget.maxSteps,
        maxRunTokens: scenario.budget.maxRunTokens,
        timeoutMs: scenario.budget.turnTimeoutMs,
        maxCostUsd: 5,
      },
    },
    policy: { inline: EVAL_AUTO_POLICY },
  };
  const parsed = parseEnvelope(compiled);
  if (!parsed.ok) {
    throw new Error(
      `场景 ${scenario.id} 的 envelope 编译失败（契约漂移）: ${parsed.errors.join("; ")}`
    );
  }
  return parsed.envelope;
}
