/**
 * Agent 计划条状态（TASK-113 自 useChatStream 抽取；会话分桶修复 2026-12-28）：
 * plan 事件 → 步骤列表 + 派生计数（完成数 / 运行中步骤）+ 展开态。
 * 纯数据域，视图渲染由 DockedPlanBar 消费。
 *
 * 会话隔离（修复：A 会话的计划面板串显到 B 会话）：
 * 步骤按 sessionId 分桶存储，派生态（planSteps/isPlanVisible/计数）全部跟随
 * 激活会话（getActiveSessionId getter，与流注册表同源）——切换会话即切换桶，
 * 切回原会话仍能看到进行中的计划；后台会话的计划写入各自的桶互不串扰。
 * 未带 sessionId 的写入回落激活会话桶（与 isActiveSession 缺省真语义对齐）。
 */
import { computed, ref } from "vue";
import type { PlanStep } from "../types";

export function useAgentPlanState(getActiveSessionId: () => string = () => "") {
  /** 会话 → 计划步骤桶（激活会话的桶由派生 computed 呈现） */
  const planStepsBySession = ref(new Map<string, PlanStep[]>());
  const isPlanExpanded = ref(true);

  /** 激活会话 id（响应式跟随 getter 引用的外部 ref） */
  const activeSessionId = computed(() => getActiveSessionId() ?? "");

  const activeBucket = computed<PlanStep[]>(
    () => planStepsBySession.value.get(activeSessionId.value) ?? []
  );

  const planSteps = computed<PlanStep[]>(() => activeBucket.value);
  const isPlanVisible = computed(() => activeBucket.value.length > 0);
  const completedStepsCount = computed(
    () => activeBucket.value.filter((s) => s.status === "done").length
  );
  const currentRunningStep = computed(() =>
    activeBucket.value.find((s) => s.status === "running")
  );

  /**
   * reducer sink 入口：计划事件到达时整表替换对应会话的桶并保持展开（用户新计划可见）。
   * sessionId 缺省写激活会话桶（事件路径已过 isActiveSession 门控；工具结果路径
   * 由 reducer 补门控后带 sessionId 透传）。
   */
  function setPlanSteps(steps: PlanStep[], sessionId?: string): void {
    const key = sessionId ?? activeSessionId.value ?? "";
    const next = new Map(planStepsBySession.value);
    next.set(key, steps);
    planStepsBySession.value = next;
    isPlanExpanded.value = true;
  }

  /** 该会话桶是否已有计划（历史水合只补空桶——不覆盖离开时的实时快照） */
  function hasSteps(sessionId?: string): boolean {
    const key = sessionId ?? activeSessionId.value ?? "";
    return (planStepsBySession.value.get(key)?.length ?? 0) > 0;
  }

  /** 清指定会话桶；无参清全部（resetTurns 全量复位用） */
  function reset(sessionId?: string): void {
    isPlanExpanded.value = true;
    if (sessionId === undefined) {
      planStepsBySession.value = new Map();
      return;
    }
    const key = sessionId ?? activeSessionId.value ?? "";
    if (!planStepsBySession.value.has(key)) return;
    const next = new Map(planStepsBySession.value);
    next.delete(key);
    planStepsBySession.value = next;
  }

  return {
    planSteps,
    isPlanExpanded,
    isPlanVisible,
    completedStepsCount,
    currentRunningStep,
    setPlanSteps,
    hasSteps,
    reset,
  };
}
