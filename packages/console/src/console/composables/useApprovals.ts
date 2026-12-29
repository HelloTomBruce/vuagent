/**
 * HITL 审批数据域：提交决策 + 当前视图/跨会话缓存双同步
 * 从原 Console.vue#submitApproval 平移
 */
import type { Ref } from "vue";
import type { Decision } from "@vuagent/ui";
import { getAgentComponent } from "@vuagent/ui";
import { defaultConsoleCopy, type VaCopyFn } from "../locale";
import { submitAction } from "../api/client";
import type { SuspendedActionItem } from "../api/client";
import type { MessageTurn } from "../types";

export interface ApprovalsOptions {
  chatTurns: Ref<MessageTurn[]>;
  sessionTurnsCache: Map<string, MessageTurn[]>;
}

/**
 * 跨会话挂起列表 → 审批收件箱条目（纯函数，Console.vue#refreshPendingActions 消费）。
 *
 * 按注册表交互级别分流（与 stream/reducer 的 suspended 分发同源，不按工具名硬编码）：
 * - L1 / 无 interaction 声明的 requiresApproval 工具（bash_run 等）：真正的批准/驳回决策；
 * - L2/L3 交互挂起（form/option_picker/wizard/data_table/协作 plan）：回传通道在
 *   会话内的交互卡（submit/cancel/patch 信封）——收件箱只做指引、不提供批准/驳回
 *   按钮。经此入口发 approved 语义 payload 会被 server 兼容映射为空值 submit：
 *   对 L2 组件必然 422（挂起仍在 +「已批准」toast 的矛盾体验），对协作计划则是
 *   绕过编辑合并语义的危险入口。
 */
export function mapSuspendedToDecisions(
  list: SuspendedActionItem[] | null | undefined,
  previous?: Decision[],
  t: VaCopyFn = defaultConsoleCopy,
  /** 归属展示名解析器（收件箱跨会话，条目须标明来源——Console 组「工作区-会话」；缺省回退 id 前 8 位） */
  sessionTitleOf?: (sessionId?: string) => string | undefined
): Decision[] {
  // 轮询每 10s 重建列表：沿用已在列表中条目的 collapsed 展开态，
  // 否则用户展开某条后会在下一次刷新被强制折回（纯视觉抖动）
  const collapsedById = new Map(previous?.map((d) => [String(d.id), d.collapsed]) ?? []);
  return (list || []).map((a, idx) => {
    const args = (a.args || {}) as Record<string, unknown>;
    const argTitle = typeof args.title === "string" && args.title.trim() ? args.title : "";
    const level = getAgentComponent(a.toolName || "")?.interaction?.level;
    const prior = collapsedById.get(String(a.actionId));
    const collapsed = prior !== undefined ? prior : idx !== 0;
    const sessionLabel = a.sessionId
      ? sessionTitleOf?.(a.sessionId) || a.sessionId.slice(0, 8)
      : undefined;
    if (level === "L2" || level === "L3") {
      const label =
        level === "L3"
          ? t("console.approvals.planPending")
          : a.toolName === "ui_form"
            ? t("console.approvals.formPending")
            : t("console.approvals.interactionPending");
      return {
        id: a.actionId,
        title: argTitle ? t("console.approvals.pendingWithTitle", { label, title: argTitle }) : label,
        detail:
          level === "L3"
            ? t("console.approvals.planPendingDetail")
            : t("console.approvals.pendingDetail"),
        source: sessionLabel,
        collapsed,
      };
    }
    const keys = Object.entries(args).map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`);
    const text = keys.join(", ");
    return {
      id: a.actionId,
      title: t("console.approvals.execRequestTitle", { toolName: a.toolName }),
      detail: text.length > 120 ? `${text.slice(0, 120)}…` : text || t("console.approvals.noArgs"),
      primary: t("console.approvals.approve"),
      secondary: t("console.approvals.reject"),
      source: sessionLabel,
      collapsed,
    };
  });
}

export function useApprovals(options: ApprovalsOptions) {
  function syncCardStatus(
    turns: MessageTurn[],
    actionId: string,
    approved: boolean,
    reason?: string
  ) {
    for (const turn of turns) {
      if (!turn.cards) continue;
      const card = turn.cards.find(
        (c) =>
          c.data?.actionId === actionId ||
          c.id === actionId ||
          c.id === `approval-${actionId}`
      );
      if (card) {
        card.data.status = approved ? "approved" : "denied";
        card.data.reason = reason;
      }
    }
  }

  /**
   * 提交 HITL 决策。第三个参数为人工填写的备注/驳回原因，
   * 契约语义对齐 @vuagent/protocol ApprovalActionPayload：reason 仅用于 manual/timeout 成因，文本走 note
   * 返回真实提交结果（调用方据此决定反馈文案，不假设成功）
   */
  async function submitApproval(actionId: string, approved: boolean, note?: string): Promise<boolean> {
    let ok = false;
    try {
      ok = await submitAction(actionId, { approved, note });
    } catch (e) {
      console.error("提交审批失败:", e);
      return false;
    }
    if (!ok) return false;

    // 1. 同步更新当前会话视图卡片状态
    syncCardStatus(options.chatTurns.value, actionId, approved, note);
    // 2. 同步更新各会话本地缓存中的卡片状态
    for (const [, cachedTurns] of options.sessionTurnsCache.entries()) {
      syncCardStatus(cachedTurns, actionId, approved, note);
    }
    return true;
  }

  return { submitApproval, mapSuspendedToDecisions };
}
