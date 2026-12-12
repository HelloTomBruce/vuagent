/**
 * 挂起物化策略表（注册即渲染 B，单一事实源）
 *
 * 把「suspended 事件如何物化为组件块」的三条规则收敛为显式策略表纯函数：
 * - L3（collab）→ skip：计划卡已由组件流渲染，物化会造成双份
 * - L1/L2（registry 声明交互组件）→ declared：componentName = toolName 直挂
 * - 其余（审批闸工具，registry 无声明）→ approval-fallback：物化为 ui_approval_card
 *
 * 设计约束（TASK-112 验收）：
 * - **中文文案不出现在本模块 / runtime 状态机层**——fallback args 只携带结构化字段
 *   （toolName/risk/timeoutMs/expiresAt/originalArgs），标题与详情 JSON 视图由
 *   VaApprovalCard 组件层从默认 props 派生；
 * - 纯函数：时间经 `now` 注入、registry 查询经 `lookupInteractionLevel` 注入，可单测钉死。
 */
import type { RegisteredComponentEntry } from "./types.js";

export type InteractionLevel = NonNullable<
  RegisteredComponentEntry["interaction"]
>["level"];

/** 单条挂起的物化计划——状态机只按计划执行（转化/新建/跳过），不含规则判断 */
export type SuspensionMaterializationPlan =
  | {
      strategy: "skip";
      componentName: null;
      args: null;
      /** L3 协作计划卡由组件流渲染，物化会双份 */
      skipReason: "L3-collab-rendered-by-component-stream";
    }
  | {
      strategy: "declared";
      componentName: string;
      args: Record<string, unknown>;
    }
  | {
      strategy: "approval-fallback";
      componentName: "ui_approval_card";
      args: Record<string, unknown>;
    };

export function resolveSuspensionMaterialization(input: {
  toolName: string;
  args: Record<string, unknown> | undefined;
  timeoutMs: number;
  /** 事件透传的工具声明风险级别（老 server 缺省 → fallback 策略保守回退 high） */
  riskLevel?: "low" | "medium" | "high";
  /** M5 审计面：硬底线命中标记——透传到卡 args，registry 据此隐藏「本会话总是允许」 */
  floor?: "hard-floor";
  /** M5 审计面：执行环境级别（卡上展示隔离强度；缺省 direct） */
  enforcement?: "direct" | "seatbelt" | "windows-account";
  now: number;
  lookupInteractionLevel: (toolName: string) => InteractionLevel | undefined;
}): SuspensionMaterializationPlan {
  const { toolName, args = {}, timeoutMs, riskLevel, floor, enforcement, now, lookupInteractionLevel } = input;
  const level = lookupInteractionLevel(toolName);

  // ---- 策略表（唯一的规则声明处）----
  if (level === "L3") {
    return {
      strategy: "skip",
      componentName: null,
      args: null,
      skipReason: "L3-collab-rendered-by-component-stream",
    };
  }
  if (level === "L1" || level === "L2") {
    return {
      strategy: "declared",
      componentName: toolName,
      args: { ...args, timeoutMs, ...(floor ? { floor } : {}), ...(enforcement ? { enforcement } : {}) },
    };
  }
  return {
    strategy: "approval-fallback",
    componentName: "ui_approval_card",
    args: {
      // 结构化字段：标题默认值/详情 JSON 视图由 VaApprovalCard 组件层派生（文案不出 runtime）
      toolName,
      risk: riskLevel ?? "high",
      timeoutMs,
      expiresAt: now + timeoutMs,
      originalArgs: { ...args },
      // 审批闸兜底挂起标记（评审 O1）：只有本策略表（服务端挂起事件驱动）会写它——
      // 前端据此才提供「本会话总是允许」入口，模型自声明的审批卡拿不到该标记
      suspensionGate: true,
      // M5 审计面：硬底线命中 → 卡上不提供「本会话总是允许」；enforcement 供展示
      ...(floor ? { floor } : {}),
      ...(enforcement ? { enforcement } : {}),
    },
  };
}
