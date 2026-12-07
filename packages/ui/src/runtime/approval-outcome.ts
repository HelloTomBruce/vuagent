/**
 * 审批终态判定（单一事实源，v0.14 评审修复）
 *
 * 背景：终态信息来自两条写入路径，形状不同——
 * ① `resumed` 事件的载荷（server ActionResponse）：`{ approved?, reason?, note?, envelope: { kind } }`
 * ② `submitAction` 的乐观信封（信封本体）：`{ kind: "submit", values: { approved, note } }` / `{ kind: "cancel", reason }`
 * 此前在 registry 的 propAdapter 里用 4 层嵌套三元就地识别，既难读也无单测。
 * 本模块把它收敛为一个纯函数（可单测、可复用），adapter 只做呈现映射。
 *
 * 语义要点：
 * - `executing` → pending（挂起中，卡片可交互）；
 * - cancel 信封 → cancelled（用户主动放弃，一等公民，不混同 denied）；
 * - approved 布尔 → approved / denied；
 * - **工具执行失败（status=error）≠ 用户拒绝**：独立 `error` 终态，避免复盘误读。
 *
 * 注意：本模块零文案（呈现文案归组件层，TASK-112 约束）。
 */

/** 审批卡可呈现的终态（error 为 v0.14 新增：工具执行失败，非用户决策） */
export type ApprovalTerminalStatus = "pending" | "approved" | "denied" | "cancelled" | "error";

export interface ApprovalTerminal {
  status: ApprovalTerminalStatus;
  /** 决策理由/说明（timeout、用户备注等）；由调用方决定是否呈现 */
  reason?: string;
}

/** 两族载荷的并集形状（全部字段可选：入参不可信） */
interface ApprovalPayloadShape {
  approved?: boolean;
  envelope?: { kind?: string };
  kind?: string;
  values?: { approved?: boolean; note?: string };
  reason?: string;
  note?: string;
}

/**
 * 读取审批终态。
 * @param ctxStatus 渲染上下文状态（streaming / executing / done / error）
 * @param result     块 result（resumed 载荷或乐观信封；不可信）
 */
export function readApprovalOutcome(ctxStatus: string, result: unknown): ApprovalTerminal {
  if (ctxStatus === "executing") return { status: "pending" };

  const payload = (result ?? {}) as ApprovalPayloadShape;
  const reason =
    typeof payload.reason === "string"
      ? payload.reason
      : typeof payload.note === "string"
        ? payload.note
        : typeof payload.values?.note === "string"
          ? payload.values.note
          : undefined;

  // ① cancel 信封（两族形状同名判别字段 kind）
  if (payload.envelope?.kind === "cancel" || payload.kind === "cancel") {
    return { status: "cancelled", reason };
  }

  // ② 批准/驳回（resumed 顶层 approved，或乐观信封 values.approved）
  const approved =
    typeof payload.approved === "boolean"
      ? payload.approved
      : typeof payload.values?.approved === "boolean"
        ? payload.values.approved
        : undefined;
  if (typeof approved === "boolean") {
    return { status: approved ? "approved" : "denied", reason };
  }

  // ③ 工具执行失败：不是用户决策，独立终态（此前错误地被映射为 denied）
  if (ctxStatus === "error") return { status: "error", reason };

  return { status: "pending" };
}
