import { describe, expect, it } from "vitest";
import { ref } from "vue";
import { useAgentPlanState } from "../src/composables/useAgentPlanState";
import type { PlanStep } from "../src/types";

const step = (id: string, status: PlanStep["status"]): PlanStep =>
  ({ id, title: id, status }) as PlanStep;

describe("useAgentPlanState（TASK-113）", () => {
  it("派生计数：完成数与运行中步骤", () => {
    const plan = useAgentPlanState();
    plan.setPlanSteps([
      step("a", "done"),
      step("b", "running"),
      step("c", "pending"),
    ]);
    expect(plan.isPlanVisible.value).toBe(true);
    expect(plan.completedStepsCount.value).toBe(1);
    expect(plan.currentRunningStep.value?.id).toBe("b");
  });

  it("setPlanSteps 保持展开（新计划可见）；reset 清空", () => {
    const plan = useAgentPlanState();
    plan.isPlanExpanded.value = false;
    plan.setPlanSteps([step("a", "pending")]);
    expect(plan.isPlanExpanded.value).toBe(true);

    plan.reset();
    expect(plan.planSteps.value).toEqual([]);
    expect(plan.isPlanVisible.value).toBe(false);
  });

  // 会话隔离（修复：A 会话计划串显到 B）：步骤按会话分桶，派生态跟随激活会话
  it("会话分桶：切换激活会话即切换桶，切回仍可见进行中的计划", () => {
    const active = ref("sess-a");
    const plan = useAgentPlanState(() => active.value);
    plan.setPlanSteps([step("a1", "running")], "sess-a");
    expect(plan.isPlanVisible.value).toBe(true);
    expect(plan.currentRunningStep.value?.id).toBe("a1");

    // 切到 B：面板隐藏（B 无计划），A 的桶保留
    active.value = "sess-b";
    expect(plan.isPlanVisible.value).toBe(false);
    expect(plan.planSteps.value).toEqual([]);

    // B 收到自己的计划 → 展示 B 的；A 桶不受污染
    plan.setPlanSteps([step("b1", "pending")], "sess-b");
    expect(plan.planSteps.value.map((s) => s.id)).toEqual(["b1"]);
    active.value = "sess-a";
    expect(plan.planSteps.value.map((s) => s.id)).toEqual(["a1"]);

    // 单参写入回落激活会话桶（事件路径已门控为激活会话）
    plan.setPlanSteps([step("a2", "done")]);
    expect(plan.planSteps.value.map((s) => s.id)).toEqual(["a2"]);
    expect(plan.completedStepsCount.value).toBe(1);
  });

  it("reset(sessionId) 只清指定桶；无参清全部", () => {
    let active = "sess-a";
    const plan = useAgentPlanState(() => active);
    plan.setPlanSteps([step("a1", "running")], "sess-a");
    plan.setPlanSteps([step("b1", "pending")], "sess-b");

    plan.reset("sess-a");
    active = "sess-b";
    expect(plan.isPlanVisible.value).toBe(true);

    plan.reset();
    expect(plan.isPlanVisible.value).toBe(false);
  });

  it("hasSteps：历史水合只补空桶的判定面", () => {
    const plan = useAgentPlanState();
    expect(plan.hasSteps("sess-x")).toBe(false);
    plan.setPlanSteps([step("x1", "running")], "sess-x");
    expect(plan.hasSteps("sess-x")).toBe(true);
    plan.reset("sess-x");
    expect(plan.hasSteps("sess-x")).toBe(false);
    // 缺省回落激活会话桶（getter 未绑定时为 ""）
    plan.setPlanSteps([step("d1", "pending")]);
    expect(plan.hasSteps()).toBe(true);
  });
});
