/**
 * @vuagent/ui - 协作计划 steps 本地草稿镜像
 *
 * VaAgentPlan 是纯 props 驱动组件：用户编辑 emit update:steps 后，若不把
 * 编辑结果回写到 props，下一次编辑仍从**原始 args.steps** 计算——前一次
 * 编辑被静默覆盖（连续编辑丢失数据 + UI 回弹旧值）。本模块按 toolCallId
 * 保存「本地累积的 steps」草稿，propAdapter 读取镜像作为渲染输入（在
 * activeProps computed 内读取即注册响应依赖，写入自动驱动回显）。
 *
 * 本地优先（local-first-interactions.md §4.1）：镜像存在即 dirty 信号——
 * 编辑增量零信封发射，submit 终态（confirm/retry）据此刻断是否全量携带
 * steps 与上报 editedFields；终态/消息换血时清理。
 */

import { reactive } from "vue";

export const planStepsMirror = reactive(new Map<string, unknown[]>());

export function getPlanStepsMirror(toolCallId: string): unknown[] | undefined {
  return planStepsMirror.get(toolCallId);
}

export function setPlanStepsMirror(toolCallId: string, steps: readonly unknown[]): void {
  planStepsMirror.set(toolCallId, steps.map((s) => ({ ...(s as Record<string, unknown>) })));
}

export function clearPlanStepsMirror(toolCallId: string): void {
  planStepsMirror.delete(toolCallId);
}

export function clearAllPlanStepsMirrors(): void {
  planStepsMirror.clear();
}
