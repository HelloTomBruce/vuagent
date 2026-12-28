/**
 * 特使契约模块（状态/协议/常量——进程、信箱、持久化与 facade 的共享底座）：
 * mission 状态机词表、终态集合、escalation 契约、退出码映射、
 * 管道事件协议版本与缓冲裁剪规则。不含任何运行时状态。
 */

/** mission 运行态（paused 为 supervisor 侧状态——子进程被 OS 冻结不自知） */
export type MissionStatus =
  | "running"
  | "paused"
  | "completed"
  | "failed"
  | "budget_exhausted"
  | "approval_denied"
  | "cancelled";

export const TERMINAL_STATUSES: ReadonlySet<MissionStatus> = new Set([
  "completed",
  "failed",
  "budget_exhausted",
  "approval_denied",
  "cancelled",
]);

export interface MissionEscalation {
  actionId: string;
  tool: string;
  args: Record<string, unknown>;
  /** 询问到达时刻（悬挂提醒 sweep 的计时起点） */
  askedAt: number;
  /** 父 agent / answer 是否已回写裁决 */
  resolved: boolean;
  decision?: "approve" | "deny" | "moot";
  /** 裁决回写时刻（answer 无 ack 超时判定的计时起点） */
  decisionAt?: number;
  /** 答复指导语（顺管道传入子任务上下文，审计留存） */
  note?: string;
  /**
   * 预算追加载荷（envoy-budget-softlanding-design §6）：budget_request 询问
   * approve 时随裁决回写。审计双路：本字段为内存统筹面（随 supervisor 生命周期）；
   * 持久化回放面在子进程 PolicyActionHub 审计（policyDecisions.budgetPatch 随
   * EnvoyReport 落盘，TASK-177）。
   */
  budgetPatch?: {
    maxSteps?: number;
    maxRunTokens?: number;
    timeoutMs?: number;
    maxCostUsd?: number;
  };
  /** 子进程已确认消费裁决行（action_ack 事件回执） */
  ackAt?: number;
  /** ack 超时仍未确认送达（诊断标记，详情面可见；不触发 auto-turn） */
  deliveryUnconfirmed?: boolean;
  /** 悬挂提醒已入队（每条询问至多提醒一次，防周期轰炸） */
  reminded?: boolean;
}

export class MissionSupervisorError extends Error {
  constructor(
    readonly code:
      | "MISSION_NOT_FOUND"
      | "CAP_REACHED"
      | "PAUSE_UNSUPPORTED"
      | "INVALID_STATE"
      | "ENTRY_NOT_FOUND",
    message: string
  ) {
    super(message);
  }
}

export function exitCodeToStatus(code: number, hasReport: boolean): MissionStatus {
  if (code === 130) return "cancelled";
  if (code === 2) return "budget_exhausted";
  if (code === 3) return "approval_denied";
  if (code === 0) return hasReport ? "completed" : "failed";
  return "failed";
}

export function reportStatusToMissionStatus(raw: string): MissionStatus {
  switch (raw) {
    case "completed":
    case "failed":
    case "budget_exhausted":
    case "approval_denied":
    case "cancelled":
      return raw;
    default:
      return "failed";
  }
}

/** 特使管道事件协议版本：子进程 writeEvent 统一打 pv stamp，server 侧漂移留痕（2026-12-25） */
export const ENVOY_EVENT_PROTOCOL_VERSION = 1;

/** 事件缓冲留存上限（#5）：超限先删最旧的非控制面事件；控制面事件（见 isControlEvent）永不淘汰 */
export const EVENTS_RETAIN_CAP = 400;

/** 缓冲留存的控制面事件（#5 裁剪：这些永不因容量淘汰；delta 级事件先到先删） */
export function isControlEvent(e: Record<string, unknown>): boolean {
  return (
    e.type === "suspended" ||
    e.type === "aborted" ||
    e.type === "action_ack" ||
    (typeof e.reportVersion === "string")
  );
}

export const MISSIONS_COLLECTION = "envoy_missions";

/** envoy 编排诊断日志开关（VUAGENT_ENVOY_DEBUG=1 时输出 stderr 轨迹） */
export const ENVOY_DEBUG = process.env.VUAGENT_ENVOY_DEBUG === "1";
