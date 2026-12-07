/**
 * 表单终态判定（单一事实源，对齐 approval-outcome.ts 模式）
 *
 * 背景：终态信息来自两条写入路径，形状不同——
 * ① resumed 载荷（server ActionResponse，见 packages/server/src/core/action-hub.ts）：
 *    `{ envelope: { kind: "submit" | "cancel", values? }, reason?: "manual" | "timeout" | "aborted" }`
 *    —— 挂起超时由 ActionHub 写 `reason: "timeout"`；abortAction 写 `reason: "aborted"`；
 * ② submitAction 的乐观信封（信封本体）：`{ kind: "submit", values }` / `{ kind: "cancel", reason }`。
 * 另保留 `status` / `props.status` 字段路径为防御性兼容位（当前无已知生产方，形状漂移时不静默失明）。
 *
 * 语义要点：
 * - `executing` → undefined（表单可交互，无回执）；
 * - cancel 信封 / `reason: "aborted"` → "cancelled"（用户主动放弃，一等公民，优先级最高）；
 * - `reason: "timeout"` → "timeout"（挂起超时，server ActionHub 真实形状）；
 * - submit 信封 → "submitted"；
 * - done 但无法识别形状 → undefined（保持旧态呈现：footer 隐藏由 disabled 兜底，不误报终态）；
 * - status=error ≠ 终态回执：错误经 fieldErrors/_root 呈现，不折叠表单。
 *
 * 注意：本模块零文案（呈现文案归组件层，TASK-112 约束）。
 */

import type { FormSettledStatus } from "../components/form/types.js";

/** 两族载荷的并集形状（全部字段可选：入参来自流式/落账数据，不可信） */
interface FormResultPayloadShape {
  kind?: string;
  envelope?: { kind?: string };
  reason?: string;
  status?: string;
  props?: { status?: string };
}

/**
 * 读取表单终态回执。
 * @param ctxStatus 渲染上下文状态（streaming / executing / done / error）
 * @param result    块 result（resumed 载荷或乐观信封；不可信）
 */
export function readFormOutcome(ctxStatus: string, result: unknown): FormSettledStatus | undefined {
  if (ctxStatus !== "done" || result === undefined || result === null) return undefined;
  if (typeof result !== "object" || Array.isArray(result)) return undefined;

  const res = result as FormResultPayloadShape;
  const env = res.envelope ?? {};
  const nested = res.props ?? {};

  // ① cancel 一等公民：信封判别字段 kind（两族同名）+ abortAction 的 reason:"aborted"
  if (
    res.kind === "cancel" ||
    env.kind === "cancel" ||
    res.reason === "aborted" ||
    nested.status === "cancelled" ||
    res.status === "cancelled"
  ) {
    return "cancelled";
  }

  // ② 挂起超时（server ActionHub reason:"timeout"）
  if (res.reason === "timeout" || res.status === "timeout") {
    return "timeout";
  }

  // ③ 已提交：resumed envelope.kind 或乐观信封 kind:"submit"
  if (
    res.kind === "submit" ||
    env.kind === "submit" ||
    nested.status === "submitted" ||
    res.status === "submitted"
  ) {
    return "submitted";
  }

  return undefined;
}
