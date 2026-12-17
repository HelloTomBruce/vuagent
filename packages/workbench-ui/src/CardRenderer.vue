<script setup lang="ts">
/**
 * Agent 动态操作卡片统一分发器（自 console 平移，P2 workbench-ui）
 * - 结构化卡片按 ActionCard.type 分发
 * - "ui" 持久化卡按 data.component（ui_* 契约名）动态分发到对应 Va* 组件
 *
 * P2 注入化改造（设计 §6：组件不发 fetch 硬边界）：
 * - submitActionEnvelope（console api client）→ onSubmitAction prop 注入，宿主装配传真实通道；
 * - useConsoleCopy（console 产品态）→ copy prop 注入，缺省 wb 内置 zh 目录；
 * - useInteractionSettings（console 产品态）→ settings prop 注入，缺省安全默认。
 */
import { computed, ref } from "vue";
import { useWbCopy } from "./locale";
import type { VaCopyFn } from "@vuagent/ui";
import {
  VaApprovalCard,
  VaForm,
  VaToolCallCard,
  vaToaster,
} from "@vuagent/ui";
import type { ActionCard, InteractionSettings } from "@vuagent/stream-domain";
import {
  getAgentComponent,
  setFormFieldErrors,
  clearFormFieldErrors,
  toFieldErrorRecord,
  setupDefaultAgentRegistry,
} from "@vuagent/ui";
import { toolCardDefaultOpen } from "@vuagent/stream-domain";
import { DEFAULT_WB_INTERACTION_SETTINGS } from "./useProcessCollapse";

/** 信封提交结果的最小形状（与 stream-domain submitActionEnvelope 返回结构兼容） */
export interface WbActionSubmitResult {
  ok: boolean;
  status: number;
  fieldErrors?: Record<string, string> | Array<{ path: string; message: string }>;
}

const props = withDefaults(
  defineProps<{
    card: ActionCard;
    /** 所属 turn 是否仍在流式输出：工具卡「结束后一并折叠」的判定信号（TASK-016 修订） */
    turnStreaming?: boolean;
    /** 信封提交通道注入：组件不发 fetch（设计 §6 硬边界），console 装配传 submitActionEnvelope */
    onSubmitAction?: (actionId: string, envelope: unknown) => Promise<WbActionSubmitResult>;
    /** 交互偏好设置注入：缺省安全默认（与 console 默认值一致） */
    settings?: InteractionSettings;
    /** 取词注入：console 装配传 wbConsoleCopy 桥以跟随宿主语言；缺省 wb 内置 zh 目录 */
    copy?: VaCopyFn;
  }>(),
  {
    turnStreaming: undefined,
    onSubmitAction: undefined,
    settings: undefined,
    copy: undefined,
  }
);

defineEmits<{
  (e: "approve"): void;
  (e: "deny", reason?: string): void;
}>();

const wbT = useWbCopy().t;
const t: VaCopyFn = (key, params) => (props.copy ?? wbT)(key, params);

// 确保内置动态 UI 卡（ui_terminal_log / ui_code_diff 等）已注册；幂等、无 import 副作用
setupDefaultAgentRegistry();

// toolcall 卡片状态映射：streaming/executing 统一为 VaToolCallCard 的 running
const callStatus = computed(() => {
  const s = props.card.data?.status as string | undefined;
  return s === "error" ? "error" : s === "done" ? "success" : "running";
});

const callSummary = computed(() => {
  const s = props.card.data?.status as string | undefined;
  if (s === "streaming") return t("wb.cardRenderer.summaryGeneratingArgs");
  if (s === "executing") return t("wb.cardRenderer.summaryExecuting");
  if (s === "error") return t("wb.cardRenderer.summaryError");
  return t("wb.cardRenderer.summaryDone");
});

const settings = computed(() => props.settings ?? DEFAULT_WB_INTERACTION_SETTINGS);

/**
 * 旧版引擎派生卡 → 内置 ui_* 组件的只读兼容映射（模块级常量：无每实例重建开销）。
 * terminal/diff/metric 卡在此转调 ui_terminal_log/ui_code_diff/ui_metric_chart，
 * 与新格式 "ui" 卡同走 AgentUIRegistry——宿主覆盖内置组件时新旧一并生效。
 */
const LEGACY_UI_CARD_MAP: Record<string, { component: string; toProps: (d: Record<string, any>) => Record<string, any> }> = {
  terminal: { component: "ui_terminal_log", toProps: (d) => ({ title: d.title, lines: d.lines }) },
  diff: {
    component: "ui_code_diff",
    toProps: (d) => ({ fileName: d.file, oldText: d.oldCode, newText: d.newCode, layout: d.view || "unified" }),
  },
  metric: { component: "ui_metric_chart", toProps: (d) => ({ title: d.title, series: d.series }) },
  tree: {
    component: "ui_file_tree",
    toProps: (d) => ({ title: d.title, tree: d.tree, defaultExpandDepth: d.defaultExpandDepth }),
  },
  trajectory: {
    component: "ui_trajectory",
    toProps: (d) => ({ events: d.events, ledgerMaxHeight: d.ledgerMaxHeight }),
  },
};

/**
 * 工具卡初始展开（TASK-016）：开关开时 streaming/executing 展开、done 收起；
 * 开关关保持原行为。VaToolCallCard 的 defaultOpen 响应式跟随（用户手动操作后不再跟随），
 * error 恒展开由 open-on-error 兜底（失败诊断不折叠）。
 */
const toolCallOpen = computed(() =>
  toolCardDefaultOpen(settings.value, {
    turnStreaming: props.turnStreaming ?? false,
    status: props.card.data?.status as string | undefined,
  })
);

/**
 * 审批卡倒计时秒数：优先按 expiresAt 墙钟换算真实剩余（组件重挂载不从头重数），
 * 无 expiresAt 的旧数据回退 expiresInSec 快照；已决策的卡片不再计时。
 */
const approvalCountdown = computed<number | undefined>(() => {
  const status = props.card.data?.status as string | undefined;
  if (status === "approved" || status === "denied") return undefined;
  const expiresAt = props.card.data?.expiresAt as number | undefined;
  if (typeof expiresAt === "number" && expiresAt > 0) {
    return Math.max(1, Math.ceil((expiresAt - Date.now()) / 1000));
  }
  return props.card.data?.expiresInSec as number | undefined;
});

const uiProps = computed<Record<string, any>>(() => props.card.data?.props || {});
const uiComponent = computed(() => String(props.card.data?.component || ""));

/* ---- Phase 2.2：纯展示 "ui" 卡统一委托 AgentUIRegistry ----
 * 内置组件由 setupDefaultAgentRegistry() 注册，业务自定义组件经
 * registerCardComponent() 桥接进同一注册表（允许同名覆盖内置）。
 * 旧版引擎派生卡经模块级 LEGACY_UI_CARD_MAP 只读兼容映射，同样走注册表。 */
const resolvedUiCard = computed<{ component: string; props: Record<string, any> } | undefined>(() => {
  const legacy = LEGACY_UI_CARD_MAP[props.card.type];
  if (legacy) return { component: legacy.component, props: legacy.toProps(props.card.data || {}) };
  if (props.card.type === "ui") return { component: uiComponent.value, props: uiProps.value };
  return undefined;
});

const uiEntry = computed(() =>
  resolvedUiCard.value ? getAgentComponent(resolvedUiCard.value.component) : undefined
);
const uiAdaptedProps = computed<Record<string, any> | undefined>(() => {
  const entry = uiEntry.value;
  const target = resolvedUiCard.value;
  if (!entry?.propAdapter || !target) return undefined;
  return entry.propAdapter(target.props, {
    status: "done",
    toolCallId: String(props.card.data?.actionId || props.card.id),
  });
});

// 提交在途：禁用提交按钮防双击/防重复信封（同时作用于 loading 态）
const formSubmitting = ref(false);

/* ---- registry 驱动的交互挂起卡渲染（Phase 1 L3 + Phase 2.2 全量并入）----
 * `type: "form"` 的挂起卡一律经 AgentUIRegistry 查表渲染——ui_form /
 * ui_option_picker / ui_wizard / ui_data_table / 协作态 ui_agent_plan，以及
 * 声明 L2/L3 的自定义组件走同一条通路（plan §6.3：不按工具名硬编码分支）。
 * L3 与 L2 的差异在信封分流：patch 增量（协作编辑）提交成功**保持 pending**
 * （挂起未终结，提前置 done 会锁死编辑器）；submit/cancel 为终态。
 * 422 fieldErrors 统一写入 @vuagent/ui form-errors 响应式通道
 * （Record 形态），由各组件 propAdapter 按自身口径（Record/数组）读取回显。 */
const interactiveEntry = computed(() => {
  const name = String(props.card.data?.toolName || "");
  if (!name) return undefined;
  const entry = getAgentComponent(name);
  const level = entry?.interaction?.level;
  return level === "L2" || level === "L3" ? entry : undefined;
});

/** 表单型条目（VaForm 承载：ui_form / ui_wizard）：loading 与终态提示槽按此判定 */
const isFormEntry = computed(() => interactiveEntry.value?.component === VaForm);
const interactiveStatus = computed(() =>
  props.card.data?.status === "pending" && !formSubmitting.value ? "executing" : "done"
);
const interactiveProps = computed<Record<string, any> | undefined>(() => {
  if (!interactiveEntry.value?.propAdapter) return undefined;
  const actionId = String(props.card.data.actionId || "");
  return interactiveEntry.value.propAdapter(props.card.data.formArgs || {}, {
    status: interactiveStatus.value,
    toolCallId: actionId,
    onSubmitAction: async (envelope: unknown) => {
      const env = envelope as {
        kind?: string;
        values?: Record<string, unknown>;
        meta?: Record<string, unknown>;
      };
      const actionId = String(props.card.data.actionId || "");
      // 提交前清上次错误（§4.2 重填闭环生命周期：clear → set → 终态 clear）
      clearFormFieldErrors(actionId);
      // cancel 信封：一等公民的「放弃」终态（不校验 values）
      if (env.kind === "cancel") {
        formSubmitting.value = true;
        try {
          const res = await props.onSubmitAction?.(actionId, { kind: "cancel" });
          if (res && res.ok) {
            if (props.card.data) props.card.data.status = "cancelled";
          } else {
            vaToaster.add({
              title: t("wb.cardRenderer.cancelFailed", { status: res?.status ?? "" }),
              description: t("wb.cardRenderer.retryLater"),
              kind: "warning",
            });
          }
        } catch (err) {
          vaToaster.add({
            title: t("wb.cardRenderer.cancelNetworkError"),
            description: err instanceof Error ? err.message : String(err),
            kind: "warning",
          });
        } finally {
          formSubmitting.value = false;
        }
        return;
      }
      // L3 patch 增量：不终结挂起——成功保持 pending（否则按钮/编辑器立刻锁死），
      // 422 把错误写入通道就地回显（mirror 已由 propAdapter 维护，编辑不回弹）
      if (env.kind === "patch") {
        try {
          const res = await props.onSubmitAction?.(actionId, {
            kind: "patch",
            values: env.values || {},
            meta: (env.meta as { editedFields?: string[] }) ?? { editedFields: [] },
          });
          if (res && !res.ok && res.fieldErrors) {
            setFormFieldErrors(actionId, toFieldErrorRecord(res.fieldErrors));
          } else if (res && !res.ok) {
            vaToaster.add({
              title: t("wb.cardRenderer.patchSyncFailed", { status: res.status }),
              description: t("wb.cardRenderer.retryLaterCheckLogs"),
              kind: "warning",
            });
          }
        } catch (err) {
          vaToaster.add({
            title: t("wb.cardRenderer.patchNetworkError"),
            description: err instanceof Error ? err.message : String(err),
            kind: "warning",
          });
        }
        return;
      }
      // submit（终态）：提交在途置 done 防 双击/防重复信封（ctx.status 自查双保险）
      formSubmitting.value = true;
      try {
        const res = await props.onSubmitAction?.(actionId, {
          kind: "submit",
          values: env.values || {},
          meta: (env.meta as { editedFields?: string[] }) ?? { editedFields: [] },
        });
        if (res && res.ok) {
          if (props.card.data) props.card.data.status = "done";
        } else if (res && res.fieldErrors) {
          // 校验失败非终态：保持 pending，422 fieldErrors 经通道就地回显供重填
          setFormFieldErrors(actionId, toFieldErrorRecord(res.fieldErrors));
        } else {
          vaToaster.add({
            title: t("wb.cardRenderer.submitFailed", { status: res?.status ?? "" }),
            description: t("wb.cardRenderer.retryLaterCheckLogs"),
            kind: "warning",
          });
        }
      } catch (err) {
        vaToaster.add({
          title: t("wb.cardRenderer.submitNetworkError"),
          description: err instanceof Error ? err.message : String(err),
          kind: "warning",
        });
      } finally {
        formSubmitting.value = false;
      }
    },
  });
});

</script>

<template>
  <div class="va-console__card-item">
    <!-- ui_* 契约持久化卡与旧版派生卡（只读映射）：统一经 AgentUIRegistry 委托（内置 + 业务自定义同一条查找路径） -->
    <template v-if="resolvedUiCard">
      <component
        v-if="uiEntry && uiAdaptedProps"
        :is="uiEntry.component"
        v-bind="uiAdaptedProps"
      />
      <!-- 未注册组件优雅降级卡片（防止未注册组件白屏） -->
      <div
        v-else
        class="va-custom-card-fallback"
        style="padding: 10px 14px; border: 1px dashed var(--va-color-border, #cbd5e1); border-radius: 8px; font-size: 13px; margin: 4px 0;"
      >
        <div style="font-weight: 600; margin-bottom: 4px; color: var(--va-color-text-subtle, #64748b);">{{ t('wb.cardRenderer.unknownComponent', { name: resolvedUiCard.component }) }}</div>
        <pre style="margin: 0; font-size: 11px; overflow-x: auto; max-height: 160px; background: var(--va-color-bg-subtle, #f8fafc); padding: 8px; border-radius: 4px;">{{ JSON.stringify(resolvedUiCard.props, null, 2) }}</pre>
      </div>
    </template>

    <!-- 工具调用链卡片 (VaToolCallCard)：start → args_delta → executing → result 全生命周期 -->
    <VaToolCallCard
      v-else-if="card.type === 'toolcall'"
      :name="card.data.toolName"
      :summary="callSummary"
      :status="callStatus"
      :args="card.data.args"
      :result="card.data.result"
      :error="card.data.error"
      :started-at="card.data.startedAt"
      :duration="card.data.duration"
      :default-open="toolCallOpen"
      :open-on-error="true"
    />

    <!-- HITL 审批卡片 (VaApprovalCard) -->
    <VaApprovalCard
      v-if="card.type === 'approval'"
      :title="card.data.title || t('wb.cardRenderer.approvalFallbackTitle', { name: card.data.toolName || t('wb.cardRenderer.toolFallback') })"
      :risk="card.data.risk"
      :preview="card.data.command"
      :detail="card.data.detail"
      :status="card.data.status || 'pending'"
      :reason="card.data.reason"
      :countdown="approvalCountdown"
      :collapsible="true"
      :default-collapsed="card.data.status === 'approved' || card.data.status === 'denied'"
      @approve="$emit('approve')"
      @deny="(reason) => $emit('deny', reason)"
    />

    <!-- 交互挂起卡（L2/L3）：registry 驱动，ui_form 一并并入；
         VaForm 型条目（form/wizard）保留终态提示槽与 loading 态 -->
    <component
      v-else-if="card.type === 'form' && interactiveEntry && interactiveProps"
      :is="interactiveEntry.component"
      v-bind="{ ...interactiveProps, ...(isFormEntry ? { loading: formSubmitting } : {}) }"
    >
      <template v-if="isFormEntry" #after-actions>
        <p v-if="card.data.status === 'timeout'" class="va-console__form-note">
          ⏱ {{ t('wb.cardRenderer.formTimeout', { kind: card.data.toolName === "ui_wizard" ? t('wb.cardRenderer.wizardLabel') : t('wb.cardRenderer.formLabel') }) }}
        </p>
        <p v-else-if="card.data.status === 'done'" class="va-console__form-note">
          {{ t('wb.cardRenderer.submitted') }}
        </p>
        <p v-else-if="card.data.status === 'cancelled'" class="va-console__form-note">
          {{ t('wb.cardRenderer.cancelled') }}
        </p>
      </template>
    </component>

  </div>
</template>
