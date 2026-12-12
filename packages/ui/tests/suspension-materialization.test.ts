/**
 * 挂起物化策略表单测（TASK-112 验收：增形逻辑零过程式分支，策略表纯函数钉死）。
 * 三条规则：L3 → skip / L1·L2 → declared 直挂 / 其余 → approval-fallback；
 * 文案约束：标题/详情默认值归 VaApprovalCard 组件层——计划产物不含任何中文文案。
 */
import { describe, expect, it } from "vitest";
import {
  resolveSuspensionMaterialization,
  type InteractionLevel,
} from "../src/runtime/suspension-materialization.js";

const NOW = 1_700_000_000_000;
const TIMEOUT = 60_000;

function makeLookup(table: Record<string, InteractionLevel>) {
  return (toolName: string) => table[toolName];
}

describe("resolveSuspensionMaterialization 策略表", () => {
  it("L3（collab）→ skip：计划卡已由组件流渲染，物化会双份", () => {
    const plan = resolveSuspensionMaterialization({
      toolName: "ui_agent_plan",
      args: {},
      timeoutMs: TIMEOUT,
      now: NOW,
      lookupInteractionLevel: makeLookup({ ui_agent_plan: "L3" }),
    });
    expect(plan).toEqual({
      strategy: "skip",
      componentName: null,
      args: null,
      skipReason: "L3-collab-rendered-by-component-stream",
    });
  });

  it("L1 / L2 声明组件 → declared 直挂（componentName=toolName，仅注入 timeoutMs）", () => {
    for (const level of ["L1", "L2"] as const) {
      const toolName = level === "L1" ? "ui_signoff_card" : "ui_form";
      const plan = resolveSuspensionMaterialization({
        toolName,
        args: { title: "部署参数", fields: [] },
        timeoutMs: TIMEOUT,
        now: NOW,
        lookupInteractionLevel: makeLookup({ [toolName]: level }),
      });
      expect(plan.strategy).toBe("declared");
      if (plan.strategy === "declared") {
        expect(plan.componentName).toBe(toolName);
        expect(plan.args).toEqual({ title: "部署参数", fields: [], timeoutMs: TIMEOUT });
      }
    }
  });

  it("L0 声明 / registry 无声明 → approval-fallback（ui_approval_card）", () => {
    for (const level of ["L0", undefined] as const) {
      const plan = resolveSuspensionMaterialization({
        toolName: "bash_run",
        args: { command: "kubectl apply" },
        timeoutMs: TIMEOUT,
        riskLevel: "medium",
        now: NOW,
        lookupInteractionLevel: makeLookup(level ? { bash_run: level } : {}),
      });
      expect(plan.strategy).toBe("approval-fallback");
      if (plan.strategy === "approval-fallback") {
        expect(plan.componentName).toBe("ui_approval_card");
        expect(plan.args).toEqual({
          toolName: "bash_run",
          risk: "medium",
          timeoutMs: TIMEOUT,
          expiresAt: NOW + TIMEOUT,
          originalArgs: { command: "kubectl apply" },
          // 审批闸兜底标记（评审 O1）：前端据此才给「本会话总是允许」入口
          suspensionGate: true,
        });
      }
    }
  });

  it("fallback：riskLevel 缺省（老 server）保守回退 high；originalArgs 为独立副本", () => {
    const sourceArgs = { command: "rm -rf /" };
    const plan = resolveSuspensionMaterialization({
      toolName: "bash_run",
      args: sourceArgs,
      timeoutMs: TIMEOUT,
      now: NOW,
      lookupInteractionLevel: () => undefined,
    });
    expect(plan.strategy).toBe("approval-fallback");
    if (plan.strategy === "approval-fallback") {
      expect(plan.args.risk).toBe("high");
      // 副本语义：策略表不得篡改调用方的原始 args 对象
      expect(plan.args.originalArgs).not.toBe(sourceArgs);
      expect(sourceArgs).toEqual({ command: "rm -rf /" });
    }
  });

  it("文案约束：fallback 产物零中文文案（declared 透传模型 args 属数据，不约束其内容）", () => {
    const fallbackPlan = resolveSuspensionMaterialization({
      toolName: "bash_run",
      args: { command: "kubectl apply" },
      timeoutMs: TIMEOUT,
      riskLevel: "high",
      now: NOW,
      lookupInteractionLevel: () => undefined,
    });
    const serialized = JSON.stringify(fallbackPlan);
    expect(serialized).not.toContain("申请权限");
    expect(serialized).not.toContain("工具 [");
    expect(serialized).not.toMatch(/[\u4e00-\u9fff]/);

    // declared 路径：runtime 只透传模型 args + 注入结构化 timeoutMs，不添加任何呈现字段
    const declaredPlan = resolveSuspensionMaterialization({
      toolName: "ui_form",
      args: { title: "表单标题", fields: [] },
      timeoutMs: TIMEOUT,
      now: NOW,
      lookupInteractionLevel: makeLookup({ ui_form: "L2" }),
    });
    if (declaredPlan.strategy === "declared") {
      expect(Object.keys(declaredPlan.args).sort()).toEqual(["fields", "timeoutMs", "title"]);
    }
    // skip 产物同理无文案
    const skipPlan = resolveSuspensionMaterialization({
      toolName: "ui_agent_plan",
      args: {},
      timeoutMs: TIMEOUT,
      now: NOW,
      lookupInteractionLevel: makeLookup({ ui_agent_plan: "L3" }),
    });
    expect(JSON.stringify(skipPlan)).not.toMatch(/[\u4e00-\u9fff]/);
  });
});
