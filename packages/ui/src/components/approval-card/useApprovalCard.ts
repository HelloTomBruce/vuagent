import { computed, ref, watch } from "vue";
import type { ApprovalCardProps, ApprovalResult, DenyReason } from "./types";
import { useCountdown } from "../../composables/useCountdown";
import { useVaCopy } from "../../locale";

/**
 * VaApprovalCard 的状态逻辑：
 * 倒计时（悬停/聚焦暂停）→ 超时自动拒绝；Enter/Esc 快捷键；审批完成自动折叠与状态持久化。
 */
export function useApprovalCard(
  props: ApprovalCardProps,
  emit: { approve: () => void; deny: (reason?: DenyReason) => void; approveSession: () => void },
) {
  const { t } = useVaCopy();

  const initialResult =
    props.status === "approved" ||
    props.status === "denied" ||
    props.status === "cancelled" ||
    props.status === "error"
      ? props.status
      : null;
  const initialDenyReason: DenyReason | undefined =
    props.reason && props.reason.toLowerCase().includes("timeout") ? "timeout" : undefined;
  const result = ref<ApprovalResult | null>(initialResult);
  /**
   * 批准的作用域（M5 自主权阶梯）：once=仅本次；session=本会话总是允许。
   * 终态行据此区分「已批准」与「已批准并加入本会话白名单」。
   */
  const approvedScope = ref<"once" | "session">("once");
  const denyReason = ref<DenyReason | undefined>(initialDenyReason);
  const paused = ref(false);
  const isCollapsed = ref<boolean>(props.defaultCollapsed ?? Boolean(initialResult));

  // 监听外部持久化传入的状态变化
  watch(
    () => props.status,
    (newVal) => {
      if (newVal === "approved" || newVal === "denied") {
        result.value = newVal;
        if (newVal === "denied" && props.reason?.toLowerCase().includes("timeout")) {
          denyReason.value = "timeout";
        }
        isCollapsed.value = true;
        stop();
      } else if (newVal === "cancelled") {
        // 用户主动放弃（cancel 一等公民）：终态呈现而非回退待审批
        result.value = "cancelled";
        isCollapsed.value = true;
        stop();
      } else if (newVal === "error") {
        // 工具执行失败（非用户决策，v0.14）：独立终态，不并入 denied
        result.value = "error";
        isCollapsed.value = true;
        stop();
      } else if (newVal === "pending") {
        result.value = null;
        isCollapsed.value = false;
        start();
      }
    }
  );

  /* ---------- 倒计时（JS 驱动，reduced-motion 下行为一致） ---------- */
  const countdownSeconds = computed(() => (result.value ? 0 : props.countdown ?? 0));
  const { remaining, start, stop } = useCountdown(countdownSeconds, paused, () => resolve("denied", "timeout"));

  const riskLabel = computed(
    () =>
      ({
        low: t("approvalCard.riskLow"),
        medium: t("approvalCard.riskMedium"),
        high: t("approvalCard.riskHigh"),
      })[props.risk ?? "medium"],
  );
  const percent = computed(() =>
    countdownSeconds.value > 0 ? (remaining.value / countdownSeconds.value) * 100 : 0,
  );

  /**
   * 统一裁决出口（评审 C2 修复）：批准分「仅本次」与「本会话总是允许」两种作用域，
   * 二者**只能发一个事件**——早先 onApproveSession 先 resolve()（内部 emit approve）
   * 再 emit approveSession，会向服务端发两次不同载荷：第一次（不带 scope）先到并
   * 落账，第二次被在途去重拦下抛错，结果是「白名单永远写不进去 + 用户看到报错」。
   */
  function resolve(
    r: ApprovalResult,
    reason?: DenyReason,
    scope: "once" | "session" = "once",
  ) {
    if (result.value) return;
    result.value = r;
    denyReason.value = reason;
    stop();
    // 审批完成自动折叠
    isCollapsed.value = true;
    if (r === "approved") {
      if (scope === "session") emit.approveSession();
      else emit.approve();
    } else {
      emit.deny(reason);
    }
  }

  function onApprove() {
    approvedScope.value = "once";
    resolve("approved");
  }
  function onDeny() {
    resolve("denied", "manual");
  }
  /**
   * 本会话总是允许（M5 阶梯）：approved 终态 + approveSession 单一事件——
   * 宿主据此在回传载荷里带 scope=session，服务端写会话级 allowlist。
   * 硬底线卡不渲染此按钮（allowSessionApprove=false），服务端亦拒绝写入。
   */
  function onApproveSession() {
    if (!props.allowSessionApprove || result.value) return;
    approvedScope.value = "session";
    resolve("approved", undefined, "session");
  }

  function toggleCollapse() {
    isCollapsed.value = !isCollapsed.value;
  }

  /* ---------- 键盘快捷键 ----------
   * 安全默认：Enter 与 Esc 均为拒绝（Esc 恒为拒绝）；
   * 仅当宿主显式传入 approveShortcut 时，Enter 才放行批准。 */
  function onKeydown(e: KeyboardEvent) {
    if (result.value) return;
    const inButton = (e.target as HTMLElement | null)?.closest?.("button") != null;
    if (e.key === "Enter" && !inButton) {
      e.preventDefault();
      if (props.approveShortcut) onApprove();
      else onDeny();
    } else if (e.key === "Escape") {
      e.preventDefault();
      onDeny();
    }
  }

  // 挂载时若未决策且有倒计时则启动
  if (!initialResult) {
    start();
  }

  return {
    result,
    approvedScope,
    denyReason,
    paused,
    remaining,
    percent,
    riskLabel,
    isCollapsed,
    toggleCollapse,
    onApprove,
    onDeny,
    onApproveSession,
    onKeydown,
  };
}
