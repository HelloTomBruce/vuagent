<script setup lang="ts">
import { VaButton } from "../button";
import { computed, onMounted, ref, useId } from "vue";
import type { ApprovalRisk, ApprovalResult, DenyReason } from "./types";
import { useApprovalCard } from "./useApprovalCard";
import { useVaCopy } from "../../locale";

const { t } = useVaCopy();

interface ApprovalCardProps {
  /** 请求文案；缺省时由 toolName 派生默认标题（文案归组件层，runtime 状态机零文案） */
  title?: string;
  /** 被挂起的工具名（title 缺省时的默认标题来源：挂起审批闸场景） */
  toolName?: string;
  detail?: string;
  risk?: ApprovalRisk;
  preview?: string;
  confirmLabel?: string;
  denyLabel?: string;
  countdown?: number;
  shortcuts?: boolean;
  /** 显式开启后 Enter=批准；缺省 Enter 与 Esc 均为拒绝（安全默认） */
  approveShortcut?: boolean;
  /** 外部传入状态持久化支持："approved" | "denied" | "pending" */
  status?: ApprovalResult | "pending";
  /** 外部传入决策原因，例如超时或用户驳回说明 */
  reason?: string;
  /** 是否支持折叠展开，默认 true */
  collapsible?: boolean;
  /** 默认是否折叠，不传时若已决策默认折叠，未决策默认展开 */
  defaultCollapsed?: boolean;
  /** M5 阶梯：是否提供「本会话总是允许」第三按钮（硬底线卡恒为 false） */
  allowSessionApprove?: boolean;
  /** 「本会话总是允许」按钮文案；缺省走 locale */
  sessionApproveLabel?: string;
}

const props = withDefaults(defineProps<ApprovalCardProps>(), {
  title: undefined,
  toolName: undefined,
  detail: undefined,
  preview: undefined,
  risk: "medium",
  confirmLabel: undefined,
  denyLabel: undefined,
  countdown: undefined,
  shortcuts: true,
  approveShortcut: false,
  status: undefined,
  reason: undefined,
  collapsible: true,
  defaultCollapsed: undefined,
  allowSessionApprove: false,
  sessionApproveLabel: undefined,
});

/** 默认标题（文案归组件层）：显式 title > 工具名派生 > 通用缺省 */
const displayTitle = computed(
  () => props.title ?? (props.toolName ? t("approvalCard.toolTitle", { toolName: props.toolName }) : t("approvalCard.defaultTitle")),
);

const emit = defineEmits<{ approve: []; deny: [reason?: DenyReason]; approveSession: [] }>();

const {
  result,
  approvedScope,
  denyReason,
  paused,
  percent,
  remaining,
  riskLabel,
  isCollapsed,
  toggleCollapse,
  onApprove,
  onDeny,
  onApproveSession,
  onKeydown,
} = useApprovalCard(props, {
  approve: () => emit("approve"),
  deny: (reason) => emit("deny", reason),
  approveSession: () => emit("approveSession"),
});

/* ---------- a11y：alertdialog 初始聚焦 + 焦点内移时暂停倒计时 ---------- */
const rootEl = ref<HTMLElement | null>(null);
const detailId = useId();

onMounted(() => {
  // 审批卡是 agent 危险操作的最后闸门（role=alertdialog）：挂载即聚焦容器，
  // 让键盘/读屏用户无需先点击即可按 Enter/Esc 拒绝。
  if (!result.value) rootEl.value?.focus();
});

// 容器自身获焦（含上面的初始聚焦）不暂停倒计时——否则"超时自动拒绝"会被静默冻结；
// 焦点进入内部按钮等可交互元素时才暂停，离开卡片即恢复。
function onFocusIn(e: FocusEvent) {
  if (e.target !== rootEl.value) paused.value = true;
}
function onFocusOut(e: FocusEvent) {
  if (e.relatedTarget && rootEl.value?.contains(e.relatedTarget as Node)) return;
  paused.value = false;
}
</script>

<template>
  <div
    ref="rootEl"
    class="va-acd"
    :class="[
      `va-acd--${props.risk}`,
      result ? `va-acd--${result}` : '',
      isCollapsed ? 'va-acd--collapsed' : '',
    ]"
    tabindex="-1"
    role="alertdialog"
    aria-modal="true"
    :aria-label="displayTitle"
    :aria-describedby="props.detail ? detailId : undefined"
    @keydown="onKeydown"
    @pointerenter="paused = true"
    @pointerleave="paused = false"
    @focusin="onFocusIn"
    @focusout="onFocusOut"
  >
    <!-- 倒计时进度条 (仅未决策且未折叠时展示) -->
    <div v-if="props.countdown && !result && !isCollapsed" class="va-acd__count" aria-hidden="true">
      <span class="va-acd__count-fill" :style="{ width: `${percent}%` }" />
    </div>

    <!-- 顶部状态与摘要栏 (支持点击折叠/展开) -->
    <header
      class="va-acd__head"
      :class="{ 'va-acd__head--clickable': props.collapsible !== false }"
      @click="props.collapsible !== false ? toggleCollapse() : null"
    >
      <span class="va-acd__risk" :data-risk="props.risk">{{ riskLabel }}</span>
      <h3 class="va-acd__title">{{ displayTitle }}</h3>

      <!-- 未决策时的倒计时提示 -->
      <span
        v-if="props.countdown && !result"
        class="va-acd__timer"
        role="timer"
        aria-live="off"
      >
        {{ t("approvalCard.autoDenyIn", { seconds: Math.ceil(remaining) }) }}
      </span>

      <!-- 决策后的徽标状态 -->
      <span v-else-if="result" class="va-acd__status-badge" :class="`va-acd__status-badge--${result}`">
        <svg v-if="result === 'approved'" class="va-acd__check-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">
          <path d="M5.5 12.5l4 4L18.5 8" />
        </svg>
        <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
          <path d="m7.5 7.5 9 9m0-9-9 9" />
        </svg>
        <span>{{ result === "approved" ? t("approvalCard.statusApproved") : result === "cancelled" ? t("approvalCard.statusCancelled") : result === "error" ? t("approvalCard.statusError") : denyReason === "timeout" ? t("approvalCard.statusTimeout") : t("approvalCard.statusDenied") }}</span>
      </span>

      <!-- 折叠/展开切换按钮 -->
      <button
        v-if="props.collapsible !== false"
        class="va-acd__collapse-btn"
        type="button"
        :aria-expanded="!isCollapsed"
        :title="isCollapsed ? t('approvalCard.expandDetails') : t('approvalCard.collapseCard')"
        @click.stop="toggleCollapse"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>
    </header>

    <!-- 可折叠正文主体（grid-rows 平滑收展；inert 防止折叠态子按钮进入 Tab 焦点序） -->
    <div class="va-acd__body" :aria-hidden="isCollapsed || undefined" :inert="isCollapsed || undefined">
      <div class="va-acd__inner">
        <div class="va-acd__main">
          <p v-if="props.detail" :id="detailId" class="va-acd__detail">{{ props.detail }}</p>
          <pre v-if="props.preview" class="va-acd__preview">{{ props.preview }}</pre>

          <!-- 待审批交互按钮组 -->
          <div v-if="!result" class="va-acd__actions">
            <VaButton class="va-acd__btn" type="button" @click.stop="onDeny">{{ props.denyLabel ?? t("approvalCard.deny") }}</VaButton>
            <!-- M5 自主权阶梯：本会话总是允许（硬底线卡不渲染——allowSessionApprove=false） -->
            <VaButton class="va-acd__btn va-acd__btn--session"
              v-if="props.allowSessionApprove"
             
              type="button"
              @click.stop="onApproveSession"
            >{{ props.sessionApproveLabel ?? t("approvalCard.approveSession") }}</VaButton>
            <VaButton variant="primary" class="va-acd__btn" type="button" @click.stop="onApprove">{{ props.confirmLabel ?? t("approvalCard.approve") }}</VaButton>
            <span v-if="props.shortcuts && !result" class="va-acd__kbd-hint">
              <template v-if="props.approveShortcut"><kbd>Enter</kbd> {{ t("approvalCard.approve") }} · <kbd>Esc</kbd> {{ t("approvalCard.deny") }}</template>
              <template v-else><kbd>Enter / Esc</kbd> {{ t("approvalCard.deny") }}</template>
            </span>
          </div>

          <!-- 决策后的结果状态行 (展开时补充显示细节) -->
          <div v-else class="va-acd__done" role="status">
            <span>{{ result === "approved" ? (approvedScope === "session" ? t("approvalCard.doneApprovedSession") : t("approvalCard.doneApproved")) : result === "cancelled" ? t("approvalCard.doneCancelled") : denyReason === "timeout" ? t("approvalCard.doneTimeout") : t("approvalCard.doneDenied") }}</span>
            <span v-if="props.detail" class="va-acd__done-detail">{{ props.detail }}</span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style src="./VaApprovalCard.css"></style>
