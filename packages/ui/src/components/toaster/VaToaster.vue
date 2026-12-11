<script setup lang="ts">
import { reactive, watch } from "vue";
import type { ToasterProps } from "./types";
import { vaToaster } from "./store";
import { useVaCopy } from "../../locale";

const { t } = useVaCopy();

withDefaults(defineProps<ToasterProps>(), { position: "bottom-right" });

/**
 * 入场级联延迟按「同一批次新入场的条目序号」计算（0/40/80ms…封顶 320ms），
 * 不用 store 全量索引——store 是尾部追加语义，全量索引会让后来单条 toast
 * 背上历史累积延迟（堆 5 条后来第 6 条要白等 200ms+）。
 * Map 为非响应式：watch 默认 pre-flush 先于重渲染执行，新条目首帧即可读到值。
 */
const enterDelay = new Map<number, number>();
let prevIds = new Set<number>();

/* 横向轻扫关闭（Touch Slop = 8px + 手势轴锁定 + 35% 阈值释放关闭） */
const swipeX = reactive<Record<number, number>>({});
const swipingId = reactive<Record<number, boolean>>({});
const dismissingId = reactive<Record<number, boolean>>({});
const dragState = new Map<number, { startX: number; startY: number; locked: "none" | "x" | "y"; width: number }>();

function onSwipeDown(id: number, e: PointerEvent) {
  if ((e.target as HTMLElement)?.closest("button")) return;
  const el = e.currentTarget as HTMLElement;
  dragState.set(id, { startX: e.clientX, startY: e.clientY, locked: "none", width: el.offsetWidth || 300 });
}

function onSwipeMove(id: number, e: PointerEvent) {
  const st = dragState.get(id);
  if (!st) return;
  const dx = e.clientX - st.startX;
  const dy = e.clientY - st.startY;
  if (st.locked === "none") {
    if (Math.hypot(dx, dy) < 8) return;
    st.locked = Math.abs(dx) >= Math.abs(dy) ? "x" : "y";
    if (st.locked === "x") {
      swipingId[id] = true;
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    }
  }
  if (st.locked === "x") {
    swipeX[id] = dx;
  }
}

function onSwipeUp(id: number, e: PointerEvent) {
  const st = dragState.get(id);
  if (!st) return;
  dragState.delete(id);
  swipingId[id] = false;
  if (st.locked === "x") {
    const el = e.currentTarget as HTMLElement;
    if (el.hasPointerCapture?.(e.pointerId)) el.releasePointerCapture(e.pointerId);
    const dx = swipeX[id] ?? 0;
    if (Math.abs(dx) >= st.width * 0.35) {
      dismissingId[id] = true;
      swipeX[id] = Math.sign(dx || 1) * Math.max(Math.abs(dx), st.width * 0.6);
      vaToaster.dismiss(id);
      return;
    }
  }
  delete swipeX[id];
}

function swipeStyle(id: number) {
  const base: Record<string, string> = { "--va-toast-stagger": `${enterDelay.get(id) ?? 0}ms` };
  const dx = swipeX[id];
  if (dx !== undefined && dx !== 0) {
    base.transform = `translate3d(${dx}px, 0, 0)`;
    if (!dismissingId[id]) {
      base.opacity = String(Math.max(0.2, 1 - Math.abs(dx) / 240));
    }
  }
  return base;
}

watch(
  () => vaToaster.state.toasts.map((t) => t.id),
  (ids) => {
    let batch = 0;
    for (const id of ids) {
      if (!prevIds.has(id)) {
        enterDelay.set(id, Math.min(batch, 8) * 40);
        batch++;
      }
    }
    prevIds = new Set(ids);
    for (const id of [...enterDelay.keys()]) {
      if (!prevIds.has(id)) {
        enterDelay.delete(id); // 已离场条目的延迟记录随手清理
        delete swipeX[id];
        delete swipingId[id];
        delete dismissingId[id];
      }
    }
  },
  { immediate: true }
);
</script>

<template>
  <div class="va-toast" :class="`va-toast--${position}`" aria-live="polite" role="status">
    <TransitionGroup name="va-toast">
      <div
        v-for="toast in vaToaster.state.toasts"
        :key="toast.id"
        class="va-toast__item"
        :class="{ 'va-toast__item--swiping': swipingId[toast.id] }"
        :data-kind="toast.kind"
        :style="swipeStyle(toast.id)"
        @pointerdown="onSwipeDown(toast.id, $event)"
        @pointermove="onSwipeMove(toast.id, $event)"
        @pointerup="onSwipeUp(toast.id, $event)"
        @pointercancel="onSwipeUp(toast.id, $event)"
      >
        <span class="va-toast__icon" aria-hidden="true">
          <svg v-if="toast.kind === 'success'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M5.5 12.5l4 4L18.5 8" /></svg>
          <svg v-else-if="toast.kind === 'danger'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9" /><path d="M12 8v4.5M12 16h.01" /></svg>
          <svg v-else-if="toast.kind === 'warning'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 9v4M12 16.5h.01M10.3 3.9 2.8 17a2 2 0 0 0 1.7 3h15a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" /></svg>
          <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></svg>
        </span>
        <div class="va-toast__body">
          <p class="va-toast__title">{{ toast.title }}</p>
          <p v-if="toast.description" class="va-toast__desc">{{ toast.description }}</p>
        </div>
        <button class="va-toast__close" type="button" :aria-label="t('toaster.close')" @click="vaToaster.dismiss(toast.id)">×</button>
      </div>
    </TransitionGroup>
  </div>
</template>

<style src="./VaToaster.css"></style>
