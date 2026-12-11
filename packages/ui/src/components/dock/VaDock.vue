<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { Columns2, Maximize2, Minimize2, Minus, Plus, Square, X } from "@lucide/vue";
import type { DockEvents, DockProps } from "./types";
import { useVaCopy } from "../../locale";

const { t } = useVaCopy();

const props = withDefaults(defineProps<DockProps>(), {
  ratio: 0.55,
  fullscreenPane: null,
  addDisabled: false,
  splitDisabled: false,
});

const emit = defineEmits<DockEvents>();

const isSplit = computed(() => props.panes.length > 1);
const fullscreen = computed(() => props.fullscreenPane ?? null);

/* 分隔条拖动：受控值本地镜像，拖动中实时 emit；靠近 0.5 磁吸中线（Threshold Detent） */
const localRatio = ref(props.ratio);
const draggingDivider = ref(false);
watch(
  () => props.ratio,
  (r) => (localRatio.value = r),
);
const dockEl = ref<HTMLElement | null>(null);
let stopDrag: (() => void) | null = null;
function onDividerDown(e: PointerEvent) {
  const el = dockEl.value;
  if (!el) return;
  stopDrag?.();
  draggingDivider.value = true;
  const target = e.target as HTMLElement | null;
  target?.setPointerCapture?.(e.pointerId);
  const move = (ev: PointerEvent) => {
    const rect = el.getBoundingClientRect();
    let r = Math.min(0.8, Math.max(0.2, (ev.clientX - rect.left) / rect.width));
    if (Math.abs(r - 0.5) < 0.015) r = 0.5;
    localRatio.value = r;
    emit("resize", Math.round(r * 100) / 100);
  };
  const cleanup = () => {
    draggingDivider.value = false;
    if (target?.hasPointerCapture?.(e.pointerId)) target.releasePointerCapture(e.pointerId);
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", cleanup);
    window.removeEventListener("pointercancel", cleanup);
    stopDrag = null;
  };
  stopDrag = cleanup;
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", cleanup);
  window.addEventListener("pointercancel", cleanup);
}
onBeforeUnmount(() => stopDrag?.());
function resetSplitRatio() {
  localRatio.value = 0.5;
  emit("resize", 0.5);
}

const splitStyle = computed(() =>
  isSplit.value && fullscreen.value === null
    ? { gridTemplateColumns: `minmax(0, ${localRatio.value}fr) 5px minmax(0, ${1 - localRatio.value}fr)` }
    : undefined,
);

function selectPane(i: number, id: string) {
  if (id !== props.panes[i]!.activeId) emit("select", i, id);
}
function toggleSplit() {
  if (isSplit.value) emit("unsplit");
  else emit("split");
}
</script>

<template>
  <div
    ref="dockEl"
    class="va-dock"
    :data-fullscreen="fullscreen !== null || undefined"
    :data-split="isSplit || undefined"
    :data-split-layout="(isSplit && fullscreen === null) || undefined"
    :data-dragging="draggingDivider || undefined"
    :style="splitStyle"
  >
    <section
      v-for="(pane, i) in props.panes"
      v-show="fullscreen === null || fullscreen === i"
      :key="i"
      class="va-dock__pane va-enter-up"
    >
      <div class="va-dock__tabs">
        <button
          v-for="tab in pane.tabs"
          :key="tab.id"
          class="va-dock__tab"
          type="button"
          :data-active="tab.id === pane.activeId || undefined"
          @click="selectPane(i, tab.id)"
        >
          <component :is="tab.icon" v-if="tab.icon" :size="12" aria-hidden="true" />
          <span class="va-dock__tab-label">{{ tab.label ?? tab.id }}</span>
          <span
            v-if="tab.closable !== false"
            class="va-dock__tabx"
            role="button"
            tabindex="0"
            :aria-label="t('dock.closeTab')"
            @click.stop="emit('close', i, tab.id)"
            @keydown.enter.prevent="emit('close', i, tab.id)"
          ><X :size="11" aria-hidden="true" /></span>
        </button>

        <button
          class="va-dock__op va-dock__op--add"
          type="button"
          :aria-label="t('dock.addPanel')"
          :disabled="props.addDisabled"
          @click="emit('add', i)"
        ><Plus :size="13" aria-hidden="true" /></button>

        <span class="va-dock__spacer" />

        <!-- 全局操作挂在最后一个可见 pane 的 tab 条尾部 -->
        <template v-if="i === (fullscreen ?? props.panes.length - 1)">
          <button v-if="!props.splitDisabled" class="va-dock__op" type="button" :aria-label="isSplit ? t('dock.unsplit') : t('dock.split')" @click="toggleSplit">
            <Columns2 v-show="!isSplit" :size="13" aria-hidden="true" />
            <Square v-show="isSplit" :size="13" aria-hidden="true" />
          </button>
          <button
            v-if="fullscreen === null && isSplit"
            class="va-dock__op"
            type="button"
            :aria-label="t('dock.fullscreenPane', { n: i + 1 })"
            @click="emit('fullscreen', i)"
          ><Maximize2 :size="13" aria-hidden="true" /></button>
          <button v-if="fullscreen !== null" class="va-dock__op" type="button" :aria-label="t('dock.exitFullscreen')" @click="emit('fullscreen', null)">
            <Minimize2 :size="13" aria-hidden="true" />
          </button>
          <button class="va-dock__op" type="button" :aria-label="t('dock.collapse')" @click="emit('collapse')">
            <Minus :size="13" aria-hidden="true" />
          </button>
        </template>
      </div>

      <div class="va-dock__body">
        <slot name="pane" :pane-index="i" :tab-id="pane.activeId">
          <p v-if="!pane.tabs.length" class="va-dock__empty va-fade-in">{{ t('dock.empty') }}</p>
        </slot>
      </div>
    </section>

    <div
      v-if="isSplit && fullscreen === null"
      class="va-dock__divider"
      role="separator"
      :aria-label="t('dock.dividerLabel')"
      @pointerdown.prevent="onDividerDown"
      @dblclick="resetSplitRatio"
    />
  </div>
</template>

<style src="./VaDock.css"></style>
