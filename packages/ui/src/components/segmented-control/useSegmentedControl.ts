import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, type Ref } from "vue";
import type { SegmentedControlProps } from "./types";

/**
 * VaSegmentedControl 的状态逻辑：
 * 滑块指示器按激活项的几何位置滑动（ResizeObserver + window.resize 重测）；
 * 支持 Pointer Capture + Touch Slop 横向拖拽划选；
 * radiogroup 语义 + 方向键移动（沿方向跳过 disabled 项）。
 */
export function useSegmentedControl(
  props: SegmentedControlProps,
  model: Ref<string>,
  root: Ref<HTMLElement | null>,
) {
  const indicator = ref({ left: 0, width: 0 });
  const dragging = ref(false);
  const activeIdx = computed(() => Math.max(0, props.options.findIndex((o) => o.value === model.value)));

  function measure() {
    const el = root.value;
    if (!el || typeof window === "undefined") return;
    const btn = el.querySelector<HTMLElement>(`[data-idx="${activeIdx.value}"]`);
    if (!btn) return;
    indicator.value = { left: btn.offsetLeft, width: btn.offsetWidth };
  }

  function onResize() {
    measure();
  }

  let resizeObserver: ResizeObserver | null = null;
  let dragStartX = 0;
  let dragActivated = false;
  let activePointerId: number | null = null;
  let suppressNextClick = false;
  let suppressTimer: ReturnType<typeof setTimeout> | null = null;
  const TOUCH_SLOP_PX = 6;

  function optionAtClientX(clientX: number) {
    const el = root.value;
    if (!el) return null;
    const buttons = [...el.querySelectorAll<HTMLElement>("[data-idx]")];
    for (const btn of buttons) {
      const rect = btn.getBoundingClientRect();
      if (clientX >= rect.left && clientX <= rect.right) {
        const idx = Number(btn.dataset.idx);
        const opt = props.options[idx];
        return opt && !opt.disabled ? opt : null;
      }
    }
    return null;
  }

  function onPointerDown(e: PointerEvent) {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    const el = root.value;
    if (!el) return;
    activePointerId = e.pointerId;
    dragStartX = e.clientX;
    dragActivated = false;
  }

  function onPointerMove(e: PointerEvent) {
    if (activePointerId !== e.pointerId) return;
    if (!dragActivated) {
      if (Math.abs(e.clientX - dragStartX) < TOUCH_SLOP_PX) return;
      dragActivated = true;
      dragging.value = true;
      root.value?.setPointerCapture?.(e.pointerId);
    }
    const opt = optionAtClientX(e.clientX);
    if (opt && opt.value !== model.value) {
      model.value = opt.value;
    }
  }

  function onPointerUp(e: PointerEvent) {
    if (activePointerId !== e.pointerId) return;
    const wasDragged = dragActivated;
    if (dragActivated && root.value?.hasPointerCapture?.(e.pointerId)) {
      root.value.releasePointerCapture(e.pointerId);
    }
    activePointerId = null;
    dragActivated = false;
    dragging.value = false;
    if (wasDragged) {
      suppressNextClick = true;
      if (suppressTimer) clearTimeout(suppressTimer);
      suppressTimer = setTimeout(() => {
        suppressNextClick = false;
        suppressTimer = null;
      }, 0);
    }
  }

  function onClickCapture(e: Event) {
    if (!suppressNextClick) return;
    suppressNextClick = false;
    if (suppressTimer) {
      clearTimeout(suppressTimer);
      suppressTimer = null;
    }
    e.stopPropagation();
    e.preventDefault();
  }

  watch(
    () => [props.options, model.value] as const,
    () => void nextTick(measure),
    { deep: false },
  );
  onMounted(() => {
    void nextTick(measure);
    if (typeof window !== "undefined") window.addEventListener("resize", onResize);
    if (typeof ResizeObserver === "function" && root.value) {
      resizeObserver = new ResizeObserver(() => measure());
      resizeObserver.observe(root.value);
    }
  });
  onBeforeUnmount(() => {
    if (typeof window !== "undefined") window.removeEventListener("resize", onResize);
    resizeObserver?.disconnect();
    resizeObserver = null;
    if (suppressTimer) {
      clearTimeout(suppressTimer);
      suppressTimer = null;
    }
  });

  function select(value: string) {
    model.value = value;
  }

  function onKeydown(e: KeyboardEvent) {
    const opts = props.options;
    const cur = activeIdx.value;
    const dir = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (dir === 0 && e.key !== "Home" && e.key !== "End") return;

    let idx =
      e.key === "Home" ? 0 : e.key === "End" ? opts.length - 1 : (cur + dir + opts.length) % opts.length;
    // 沿方向跳过 disabled 项
    let guard = opts.length;
    while (opts[idx]?.disabled && guard-- > 0) {
      idx = (idx + dir + opts.length) % opts.length;
    }
    const target = opts[idx];
    if (!target || target.disabled) return;
    e.preventDefault();
    model.value = target.value;
    root.value?.querySelector<HTMLElement>(`[data-idx="${idx}"]`)?.focus();
  }

  return { indicator, dragging, activeIdx, select, onKeydown, onPointerDown, onPointerMove, onPointerUp, onClickCapture };
}
