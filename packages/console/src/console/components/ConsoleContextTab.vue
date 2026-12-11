<script setup lang="ts">
/**
 * 「上下文」tab 的宿主组件（TASK-116）：把数据域 + 交互从 Console.vue 里分出来。
 *
 * 边界约定：
 * - 本组件持有 `useSessionContext`（快照/明细/导出），并负责剪贴板与下载这类**浏览器侧**动作；
 * - Console.vue 只传「当前会话 + 实时水位 + 运行态」，接 `compact`（它要同步 chat 仪表）与
 *   `locate-turn`（它要切主区 tab）；
 * - 水位口径：运行中优先实时 SSE（usage 事件），否则用快照重算值；清单永远来自快照。
 *   两者不一致时视图头部如实标注「运行中 · 采样自第 N 步」——不做假实时。
 */
import { computed, watch } from "vue";
import { useConsoleCopy } from "../locale";
import { VaContextView, vaToaster } from "@vuagent/ui";
import type {
  ContextInventory,
  ContextMeter,
  ContextPart,
  ContextSelection,
} from "@vuagent/ui";
import { useSessionContext } from "../composables/useSessionContext";

const props = defineProps<{
  /** 当前会话 id（空串 = 未选会话） */
  sessionId: string;
  /** 本 tab 是否当前可见（v-show 下组件常驻，进入时才拉快照） */
  active: boolean;
  running: boolean;
  compacting: boolean;
  /** 实时 SSE 分段（usage 事件 parts） */
  liveParts: ContextPart[];
  /** 实时窗口占用（最近一步 prompt+completion） */
  liveUsed: number;
  /** 实时窗口容量（模型声明） */
  liveLimit: number;
}>();

const emit = defineEmits<{
  compact: [];
  "locate-turn": [turnIndex: number];
}>();

const { t } = useConsoleCopy();

const ctxView = useSessionContext(() => props.sessionId);
const snapshot = computed(() => ctxView.snapshot.value);

/** 水位：运行中取实时值，其余取快照；剩余按当前 used 重算（快照的 remaining 会与实时值脱节） */
const meter = computed<ContextMeter>(() => {
  const snap = snapshot.value;
  const live = props.running;
  const parts = live && props.liveParts.length > 0 ? props.liveParts : (snap?.parts ?? []);
  const used = live && props.liveUsed > 0 ? props.liveUsed : (snap?.used ?? 0);
  const budget = snap?.budget;
  return {
    parts,
    capacity: snap?.capacity || props.liveLimit,
    used,
    ...(budget !== undefined ? { budget } : {}),
    ...(budget !== undefined ? { remaining: Math.max(0, budget - used) } : {}),
    usedSource: live && props.liveUsed > 0 ? "reported" : snap?.usedSource,
  };
});

const inventory = computed<ContextInventory>(() => ({
  groups: snapshot.value?.groups ?? [],
  truncated: snapshot.value?.truncated,
  systemDrift: snapshot.value?.systemDrift ?? null,
}));

const selection = computed<ContextSelection>(() => ({
  selectedId: ctxView.selectedId.value,
  detail: ctxView.detail.value,
  detailLoading: ctxView.detailLoading.value,
}));

const emptyReason = computed<"no_session" | "no_history">(() =>
  props.sessionId ? "no_history" : "no_session"
);

/* ---------- 刷新时机：进入 tab / 切会话 / 轮次结束 / 压缩完成 ---------- */
watch(
  () => [props.active, props.sessionId] as const,
  ([active, sid]) => {
    if (active && sid) void ctxView.refresh();
  },
  { immediate: true }
);
watch(
  () => props.running,
  (running, prev) => {
    // 轮次结束：服务端已落新 checkpoint，快照需要重拉（否则水位与清单停在上一轮）
    if (prev === true && !running && props.active) void ctxView.refresh();
  }
);
watch(
  () => props.compacting,
  (compacting, prev) => {
    // 压缩成功/失败都重拉：历史块被折叠后清单必须跟着变
    if (prev === true && !compacting) void ctxView.refresh();
  }
);

/* ---------- 交互 ---------- */

/** 选中项：再点同一行即取消（与轨迹主从一致） */
function onSelect(id: string | null) {
  if (!id || ctxView.selectedId.value === id) {
    ctxView.clearSelection();
    return;
  }
  void ctxView.selectItem(id);
}

async function copyToClipboard(text: string, okTitle: string) {
  try {
    await navigator.clipboard.writeText(text);
    vaToaster.add({ title: okTitle, kind: "success" });
  } catch (e) {
    vaToaster.add({
      title: t("console.contextTab.copyFailed"),
      description: e instanceof Error ? e.message : String(e),
      kind: "danger",
    });
  }
}

/** 复制完整系统提示：走服务端端点取「模型实际收到的字节」，不在前端拼块 */
async function onCopySystemPrompt() {
  const text = await ctxView.fetchSystemPrompt();
  if (!text) {
    vaToaster.add({ title: t("console.contextTab.noSystemPrompt"), kind: "info" });
    return;
  }
  await copyToClipboard(text, t("console.contextTab.copiedSystemPrompt", { count: text.length }));
}

async function onCopyItem() {
  const text = ctxView.detail.value?.text;
  if (!text) return;
  await copyToClipboard(text, t("console.contextTab.copiedItem"));
}

/** 导出快照 JSON（本地下载；带导出时刻，便于事后对账） */
function onExport() {
  const json = ctxView.exportJson();
  if (!json) {
    vaToaster.add({ title: t("console.contextTab.nothingToExport"), kind: "info" });
    return;
  }
  const blob = new Blob([json], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `context-${props.sessionId || "session"}.json`;
  // 必须挂到 DOM 上再点：Safari 对游离节点的 click() 会静默忽略
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  vaToaster.add({ title: t("console.contextTab.exported"), kind: "success" });
}
</script>

<template>
  <VaContextView
    :meter="meter"
    :inventory="inventory"
    :selection="selection"
    :loading="ctxView.loading.value"
    :error="ctxView.error.value || null"
    :empty-reason="emptyReason"
    :sampling-step="snapshot?.samplingStep ?? null"
    :running="props.running"
    :compacting="props.compacting"
    @select="onSelect"
    @retry="ctxView.refresh()"
    @compact="emit('compact')"
    @copy-system-prompt="onCopySystemPrompt"
    @copy-item="onCopyItem"
    @export="onExport"
    @locate-turn="(turnIndex) => emit('locate-turn', turnIndex)"
  />
</template>
