/**
 * FLIP 对象恒常性列表动画（Object Constancy）：
 * 当列表重排或卡片跨列迁移时，先在 DOM 更新前记录元素几何坐标（First），
 * DOM 更新后测量新位置（Last），以反向 transform 瞬时归位（Invert），
 * 并在下一帧平滑过渡回零（Play）。
 *
 * SSR / reduced-motion 安全：无 window/rAF 或 prefers-reduced-motion: reduce 时直接跳过。
 */
import { nextTick, onScopeDispose, type Ref } from "vue";

export interface UseFlipListOptions {
  /** 选择带有唯一 key 属性的子元素（默认 [data-flip-key]） */
  selector?: string;
  /** 过渡时长 ms（默认对齐 --va-dur-3 = 300ms） */
  durationMs?: number;
}

export function useFlipList(
  container: Ref<HTMLElement | null>,
  options: UseFlipListOptions = {},
) {
  const selector = options.selector ?? "[data-flip-key]";
  const durationMs = options.durationMs ?? 300;
  let snapshot = new Map<string, DOMRect>();
  let pendingRaf: number | null = null;
  const activeCleanups = new WeakMap<HTMLElement, () => void>();

  const reducedMotion = () =>
    typeof window !== "undefined" && (window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false);

  /** DOM 变更前调用（watch flush: 'pre'），记录当前元素包围盒 */
  function capture() {
    snapshot.clear();
    const root = container.value;
    if (!root || typeof window === "undefined" || reducedMotion()) return;
    for (const el of root.querySelectorAll<HTMLElement>(selector)) {
      const key = el.dataset.flipKey;
      if (key) snapshot.set(key, el.getBoundingClientRect());
    }
  }

  /** DOM 变更后调用（watch flush: 'post'），执行 Invert + Play */
  async function play() {
    const root = container.value;
    if (!root || snapshot.size === 0 || typeof requestAnimationFrame !== "function" || reducedMotion()) {
      snapshot.clear();
      return;
    }
    const prev = snapshot;
    snapshot = new Map();
    await nextTick();

    const animating: Array<{ el: HTMLElement; dx: number; dy: number }> = [];
    for (const el of root.querySelectorAll<HTMLElement>(selector)) {
      const key = el.dataset.flipKey;
      if (!key) continue;
      const oldRect = prev.get(key);
      if (!oldRect) continue;
      const newRect = el.getBoundingClientRect();
      const dx = oldRect.left - newRect.left;
      const dy = oldRect.top - newRect.top;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;
      activeCleanups.get(el)?.();
      el.style.transition = "none";
      el.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
      animating.push({ el, dx, dy });
    }

    if (animating.length === 0) return;
    if (pendingRaf !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(pendingRaf);
    }

    pendingRaf = requestAnimationFrame(() => {
      pendingRaf = null;
      for (const { el } of animating) {
        el.style.transition = `transform ${durationMs}ms var(--va-ease, cubic-bezier(0.22, 1, 0.36, 1))`;
        el.style.transform = "translate3d(0, 0, 0)";
        let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
        const cleanup = () => {
          if (fallbackTimer !== null) {
            clearTimeout(fallbackTimer);
            fallbackTimer = null;
          }
          el.style.transition = "";
          el.style.transform = "";
          el.removeEventListener("transitionend", cleanup);
          activeCleanups.delete(el);
        };
        activeCleanups.set(el, cleanup);
        el.addEventListener("transitionend", cleanup);
        fallbackTimer = setTimeout(cleanup, durationMs + 60);
      }
    });
  }

  onScopeDispose(() => {
    if (pendingRaf !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(pendingRaf);
      pendingRaf = null;
    }
  });

  return { capture, play };
}
