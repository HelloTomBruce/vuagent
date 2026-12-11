<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { ChevronDown, ChevronRight, Copy, Crosshair, Download, RotateCw } from "@lucide/vue";
import { VaContextWindow } from "../context-window";
import { formatTokens } from "../../utils/format";
import {
  type ContextDetail,
  type ContextItem,
  type ContextViewEvents,
  type ContextViewProps,
} from "./types";
import { useContextView } from "./useContextView";
import { useVaCopy } from "../../locale";

const { t } = useVaCopy();

const props = withDefaults(defineProps<ContextViewProps>(), {
  selection: () => ({}),
  running: false,
  compacting: false,
  loading: false,
  emptyReason: undefined,
  samplingStep: null,
  error: null,
});

const emit = defineEmits<ContextViewEvents>();

const {
  remainingTokens,
  budgetPercent,
  isEmpty,
  rows,
  toggleGroup,
  toggleAll,
  allCollapsed,
  totalRows,
  topItems,
  collapsed,
  selectedItem,
} = useContextView(props);

const detail = computed<ContextDetail | null>(() => props.selection?.detail ?? null);
const detailLoading = computed(() => props.selection?.detailLoading === true);
const selectedId = computed(() => props.selection?.selectedId ?? null);

/* ---------- 行徽标：只显示「有信息量」的族，来源=内置不占位 ---------- */
const FLAG_HIDDEN = new Set(["builtin"]);
function flagsOf(item: ContextItem | null): string[] {
  if (!item) return [];
  return (item.flags ?? []).filter((f) => !FLAG_HIDDEN.has(f));
}

const groupCountLabel = (group: { id: string; items: unknown[] }): string =>
  group.id === "history"
    ? t("contextView.turnCount", { count: group.items.length })
    : t("contextView.itemCount", { count: group.items.length });

/** 徽标文案：经 t() 按当前 locale 取值（flag id 直接拼键，未知 flag 原样透传） */
const KNOWN_FLAGS = new Set(["builtin", "workspace", "session", "user", "deferred", "mcp", "archived", "compacted", "image", "disabled"]);
function flagLabel(flag: string): string {
  return KNOWN_FLAGS.has(flag) ? t(`contextView.flag${flag[0].toUpperCase()}${flag.slice(1)}`) : flag;
}

/* ---------- 键盘漫游（roving tabindex：树内只留一个 Tab 停靠点） ---------- */
const listEl = ref<HTMLElement | null>(null);
const focusId = ref<string | null>(null);

// rows 变化时保证停靠点仍有效（折叠/刷新后旧 id 可能已不可见）
watch(
  rows,
  (next) => {
    if (focusId.value && next.some((r) => r.id === focusId.value)) return;
    focusId.value = next[0]?.id ?? null;
  },
  { immediate: true }
);

function focusRow(id: string) {
  focusId.value = id;
  void nextTick(() => {
    const el = listEl.value?.querySelector<HTMLElement>(`[data-row="${CSS.escape(id)}"]`);
    el?.focus();
  });
}

function moveFocus(delta: 1 | -1) {
  const list = rows.value;
  if (list.length === 0) return;
  const current = list.findIndex((r) => r.id === focusId.value);
  const next = current < 0 ? 0 : Math.min(list.length - 1, Math.max(0, current + delta));
  focusRow(list[next].id);
}

function onTreeKeydown(e: KeyboardEvent) {
  const list = rows.value;
  if (list.length === 0) return;
  if (e.key === "ArrowDown") {
    e.preventDefault();
    moveFocus(1);
    return;
  }
  if (e.key === "ArrowUp") {
    e.preventDefault();
    moveFocus(-1);
    return;
  }
  if (e.key === "Home") {
    e.preventDefault();
    focusRow(list[0].id);
    return;
  }
  if (e.key === "End") {
    e.preventDefault();
    focusRow(list[list.length - 1].id);
    return;
  }
  const row = list.find((r) => r.id === focusId.value);
  if (!row || row.kind !== "group") return;
  // 分组头：←→ 折叠/展开（与 aria-expanded 语义一致），Enter/Space 走原生 click
  if (e.key === "ArrowLeft" && !row.collapsed) {
    e.preventDefault();
    toggleGroup(row.group.id);
  } else if (e.key === "ArrowRight" && row.collapsed) {
    e.preventDefault();
    toggleGroup(row.group.id);
  }
}

function onGroupActivate(groupId: string) {
  toggleGroup(groupId);
}

function onItemActivate(id: string) {
  // 选中项可能在折叠的分组里（如从「最占空间」点进来）：先展开，再把行滚进视野
  const gid = props.inventory.groups.find((g) => g.items.some((i) => i.id === id))?.id;
  if (gid && collapsed.value.has(gid)) toggleGroup(gid);
  focusId.value = id;
  void nextTick(() => {
    listEl.value
      ?.querySelector<HTMLElement>(`[data-row="${CSS.escape(id)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  });
  emit("select", selectedId.value === id ? null : id);
}

/* ---------- 详情区 ---------- */
const detailFlags = computed(() => {
  const flags = flagsOf(selectedItem.value);
  if (detail.value?.sent === false && !flags.includes("deferred")) flags.push("deferred");
  if (detail.value?.enabled === false && !flags.includes("disabled")) flags.push("disabled");
  return flags;
});

const detailTitle = computed(() => detail.value?.id ?? selectedItem.value?.label ?? t("contextView.detailTitle"));

/** 空态文案：三种成因分开说，不合并成一句「暂无数据」 */
const emptyHint = computed(() => {
  if (props.emptyReason === "no_session") {
    return { title: t("contextView.emptyNoSessionTitle"), sub: t("contextView.emptyNoSessionSub") };
  }
  return {
    title: t("contextView.emptyNoHistoryTitle"),
    sub: t("contextView.emptyNoHistorySub"),
  };
});
</script>

<template>
  <div class="va-ctxv" :data-running="props.running || undefined">
    <!-- 水位带：复用 VaContextWindow（分段格 + 压缩入口），本组件只补口径说明 -->
    <header class="va-ctxv__head">
      <VaContextWindow
        :parts="props.meter.parts"
        :capacity="props.meter.capacity"
        :removable="false"
        :compacting="props.compacting"
        @compact="emit('compact')"
      />
      <div class="va-ctxv__meta">
        <span v-if="remainingTokens !== undefined" class="va-ctxv__meta-item">
          {{ t("contextView.remaining") }} <b>{{ formatTokens(remainingTokens) }}</b>
        </span>
        <span v-if="budgetPercent !== undefined" class="va-ctxv__meta-item">
          {{ t("contextView.budget") }} {{ budgetPercent }}%
        </span>
        <span v-if="props.meter.usedSource" class="va-ctxv__meta-item va-ctxv__meta-item--soft">
          {{ t("contextView.usedSource", { source: props.meter.usedSource === "reported" ? t("contextView.sourceReported") : t("contextView.sourceEstimate") }) }}
        </span>
        <span class="va-ctxv__meta-item va-ctxv__meta-item--soft">{{ t("contextView.partsEstimated") }}</span>
        <span v-if="props.running" class="va-ctxv__meta-item va-ctxv__meta-item--live">
          <i class="va-ctxv__pulse" aria-hidden="true" />
          {{ t("contextView.running") }}{{ props.samplingStep ? t("contextView.sampling", { step: props.samplingStep }) : "" }}
        </span>
        <span
          v-if="props.inventory.systemDrift?.diverged"
          class="va-ctxv__meta-item va-ctxv__meta-item--warn"
          :title="t('contextView.systemDriftTitle', { snapshotTokens: formatTokens(props.inventory.systemDrift.snapshotTokens), assembledTokens: formatTokens(props.inventory.systemDrift.assembledTokens) })"
        >
          {{ t("contextView.systemDrift", { snapshotTokens: formatTokens(props.inventory.systemDrift.snapshotTokens) }) }}
        </span>
        <span v-if="props.inventory.truncated" class="va-ctxv__meta-item va-ctxv__meta-item--warn">
          {{ t("contextView.listTruncated") }}
        </span>
      </div>
    </header>

    <div class="va-ctxv__body">
      <!-- 分区清单（分组头可折叠；键盘 ↑↓ 漫游、←→ 折叠） -->
      <div
        ref="listEl"
        class="va-ctxv__list"
        role="tree"
        :aria-label="t('contextView.listAriaLabel')"
        @keydown="onTreeKeydown"
      >
        <div v-if="!props.loading && !isEmpty && !props.error" class="va-ctxv__list-head">
          <span class="va-ctxv__list-sum">{{ t("contextView.listSummary", { groups: props.inventory.groups.length, items: totalRows }) }}</span>
          <button class="va-ctxv__expand-all" type="button" @click="toggleAll">
            {{ allCollapsed ? t("contextView.expandAll") : t("contextView.collapseAll") }}
          </button>
        </div>

        <!-- 失败优先于空态：404/403/500 不能显示成「本来就没有历史」 -->
        <div v-if="props.error" class="va-ctxv__error" role="alert">
          <b>{{ t("contextView.loadFailed") }}</b>
          <small>{{ props.error }}</small>
          <button class="va-act va-act--sm" type="button" @click="emit('retry')">
            <RotateCw :size="12" aria-hidden="true" />{{ t("contextView.retry") }}
          </button>
        </div>

        <p v-else-if="props.loading" class="va-ctxv__hint">{{ t("contextView.loading") }}</p>
        <div v-else-if="isEmpty" class="va-ctxv__empty">
          <b>{{ emptyHint.title }}</b>
          <small>{{ emptyHint.sub }}</small>
        </div>

        <template v-else-if="!props.error">
          <template v-for="row in rows" :key="row.id">
            <button
              v-if="row.kind === 'group'"
              class="va-ctxv__group"
              type="button"
              role="treeitem"
              :aria-expanded="!row.collapsed"
              :tabindex="focusId === row.id ? 0 : -1"
              :data-row="row.id"
              @click="onGroupActivate(row.group.id)"
            >
              <ChevronRight v-if="row.collapsed" :size="13" aria-hidden="true" />
              <ChevronDown v-else :size="13" aria-hidden="true" />
              <span class="va-ctxv__group-label">{{ row.group.label }}</span>
              <span class="va-ctxv__group-count">{{ groupCountLabel(row.group) }}</span>
              <span class="va-ctxv__row-tokens">{{ formatTokens(row.group.tokens) }}</span>
            </button>

            <button
              v-else
              class="va-ctxv__row"
              type="button"
              role="treeitem"
              :aria-selected="selectedId === row.item.id"
              :tabindex="focusId === row.id ? 0 : -1"
              :data-row="row.id"
              :data-selected="selectedId === row.item.id || undefined"
              :data-muted="row.item.counted === false || undefined"
              :data-disabled-row="row.item.enabled === false || undefined"
              @click="onItemActivate(row.item.id)"
            >
              <i class="va-ctxv__dot" :data-kind="row.item.kind" aria-hidden="true" />
              <span class="va-ctxv__row-main">
                <span class="va-ctxv__row-label">
                  {{ row.item.label }}
                  <span
                    v-for="f in flagsOf(row.item)"
                    :key="f"
                    class="va-ctxv__flag"
                    :data-flag="f"
                  >{{ flagLabel(f) }}</span>
                </span>
                <span v-if="row.item.preview" class="va-ctxv__row-preview">{{ row.item.preview }}</span>
              </span>
              <span class="va-ctxv__row-tokens">
                {{ row.item.counted === false && row.item.tokens === 0 ? "—" : formatTokens(row.item.tokens) }}
              </span>
            </button>
          </template>
        </template>
      </div>

      <!-- 详情：全文/JSON 按需拉取后由父层回填 -->
      <aside v-if="!isEmpty && !props.error" class="va-ctxv__detail" role="region" :aria-label="detailTitle">
        <div v-if="detailLoading" class="va-ctxv__detail-empty">{{ t("contextView.detailLoading") }}</div>
        <template v-else-if="detail">
          <header class="va-ctxv__detail-head">
            <span class="va-ctxv__detail-title">{{ selectedItem?.label ?? detail.id }}</span>
            <span class="va-ctxv__detail-tokens">{{ formatTokens(detail.tokens ?? 0) }}</span>
            <span v-if="detail.roles" class="va-ctxv__detail-roles">{{ detail.roles }}</span>
            <button
              class="va-act va-act--sm va-ctxv__detail-copy"
              type="button"
              @click="emit('copyItem', detail.id)"
            >
              <Copy :size="12" aria-hidden="true" />{{ t("messageActions.copy") }}
            </button>
            <button
              v-if="(selectedItem?.turnIndex ?? -1) >= 0"
              class="va-act va-act--sm"
              type="button"
              @click="emit('locateTurn', selectedItem!.turnIndex as number)"
            >
              <Crosshair :size="12" aria-hidden="true" />{{ t("contextView.locateInTrajectory") }}
            </button>
          </header>

          <p v-if="detail.description" class="va-ctxv__detail-desc">{{ detail.description }}</p>
          <pre class="va-ctxv__code">{{ detail.text }}</pre>

          <footer class="va-ctxv__detail-foot">
            <span v-if="detailFlags.length" class="va-ctxv__detail-flags">
              <span v-for="f in detailFlags" :key="f" class="va-ctxv__flag" :data-flag="f">
                {{ flagLabel(f) }}
              </span>
            </span>
            <span v-if="detail.truncated" class="va-ctxv__detail-warn">{{ t("contextView.detailTruncated") }}</span>
          </footer>
        </template>
        <div v-else class="va-ctxv__detail-empty">
          <p class="va-ctxv__detail-tip">{{ t("contextView.detailEmptyTip") }}</p>
          <div v-if="topItems.length > 0" class="va-ctxv__top">
            <span class="va-ctxv__top-title">{{ t("contextView.topTitle") }}</span>
            <button
              v-for="item in topItems"
              :key="item.id"
              class="va-ctxv__top-row"
              type="button"
              @click="onItemActivate(item.id)"
            >
              <i class="va-ctxv__dot" :data-kind="item.kind" aria-hidden="true" />
              <span class="va-ctxv__top-main">
                <span class="va-ctxv__top-label">{{ item.label }}</span>
                <span v-if="item.preview" class="va-ctxv__top-preview">{{ item.preview }}</span>
              </span>
              <span class="va-ctxv__top-tokens">{{ formatTokens(item.tokens) }}</span>
            </button>
          </div>
        </div>
      </aside>
    </div>

    <footer class="va-ctxv__foot">
      <button class="va-act va-act--sm" type="button" @click="emit('copySystemPrompt')">
        <Copy :size="12" aria-hidden="true" />{{ t("contextView.copySystemPrompt") }}
      </button>
      <button class="va-act va-act--sm" type="button" @click="emit('export')">
        <Download :size="12" aria-hidden="true" />{{ t("contextView.exportSnapshot") }}
      </button>
      <span class="va-ctxv__spacer" />
      <span class="va-ctxv__foot-hint">
        {{ t("contextView.footnote") }}
      </span>
    </footer>
  </div>
</template>

<style src="./VaContextView.css"></style>
