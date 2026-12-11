<script setup lang="ts">
/**
 * VaTurnRail —— 多轮对话右侧「快速跳转轨」（harness 客户端的 turn rail / scroll-spy 轨）。
 *
 * 解决的问题：长会话里只能靠滚动找某一轮提问。本组件在消息流右侧渲染一列轮次标记：
 * - 点击 / 回车 → 平滑定位到对应轮次锚点（容器内 [data-turn-id="<id>"]）；
 * - 阅读位置变化 → 滚动监听取当前轮次，高亮（aria-current）并填充进度轨；
 * - ↑/↓/Home/End → 在轨内移动并直接跳转（焦点跟随，纯键盘可用）；
 * - 悬停/聚焦 → 左侧预览卡显示「#N + 文案」。
 *
 * 与贴底跟随（useStickToBottom）的协作：跳转会写入 scrollTop，父级的 scroll 监听到
 * 「离底」后自然解除钉底，无需本组件额外通知；跳到底部附近父级自行恢复跟随。
 *
 * 定位方式：组件不猜 DOM 结构，锚点由消费方在轮次行上挂属性（默认 data-turn-id），
 * 与 items[].id 一一对应；找不到锚点的轮次静默跳过（只渲染标记，不可跳）。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { TurnRailEvents, TurnRailProps, TurnRailItem } from "./types";
import { useVaCopy } from "../../locale";

const { t } = useVaCopy();

const props = withDefaults(defineProps<TurnRailProps>(), {
  items: () => [],
  container: null,
  anchorAttr: "data-turn-id",
  offset: 16,
  minItems: 1,
  maxHeight: "",
  preview: true,
  floating: true,
  activeId: "",
  ariaLabel: undefined,
});

const emit = defineEmits<TurnRailEvents>();

/** 锚点顶边越过容器顶边该距离即视为「当前轮」（与轮次行间距同量级） */
const SPY_TOP_PX = 96;

/**
 * 距底该距离内视为贴底（与 useStickToBottom 的 64px 阈值无关：这里只判「已到末尾」）。
 * 取 1px 而非更宽的手感值：末尾轮次的跳转常被夹到最大 scrollTop 附近，阈值放宽会把
 * 「跳到倒数第二轮、恰好离底 2px」误判成最后一轮，出现点 A 高亮 B 的错位。
 */
const BOTTOM_EPSILON_PX = 1;

const rootRef = ref<HTMLElement | null>(null);
const buttons = ref<(HTMLElement | null)[]>([]);

/** 非受控模式下的自算当前项；受控（activeId 非空）时以后者为准 */
const selfActiveId = ref("");
const activeId = computed(() => props.activeId || selfActiveId.value);
const activeIndex = computed(() => Math.max(0, props.items.findIndex((item) => item.id === activeId.value)));

/** 轮次太少时轨道只是噪音：≤ minItems 直接隐藏（minItems=0 可强制常显） */
const visible = computed(() => props.items.length > props.minItems);

/** 进度轨填充比例（当前项在轮次序列中的位置，0..1） */
const progress = computed(() => {
  const total = props.items.length;
  if (total <= 1) return 0;
  return Math.min(1, Math.max(0, activeIndex.value / (total - 1)));
});

function labelOf(item: TurnRailItem, index: number) {
  const text = (item.label ?? "").replace(/\s+/g, " ").trim();
  return text || t("turnRail.turnLabel", { n: index + 1 });
}

/* ---------------- 锚点查找与几何 ---------------- */

/** 属性选择器取值转义（id 含引号/反斜杠时不至于拼出非法选择器） */
function escapeAttr(value: string) {
  return value.replace(/["\\]/g, "\\$&");
}

function anchorOf(id: string): HTMLElement | null {
  const el = props.container;
  if (!el) return null;
  return el.querySelector<HTMLElement>(`[${props.anchorAttr}="${escapeAttr(id)}"]`);
}

/* ---------------- 滚动跟随（scroll-spy） ---------------- */

let rafId: number | null = null;
let boundEl: HTMLElement | null = null;
let observer: ResizeObserver | null = null;

function measure() {
  const el = props.container;
  if (!el || props.items.length === 0) return;
  const containerTop = el.getBoundingClientRect().top;
  let next = props.items[0].id;
  // 贴底时直接取最后一轮：末尾轮次的锚点可能永远无法滚到阈值以内（内容不够长 /
  // 跳转被夹到最大 scrollTop），若仍按几何判定，点最后一枚标记会「点了没反应」。
  // 仅在容器确实可滚（内容超出视口）时启用：内容一屏放得下时不存在「贴底」语义，
  // 应回落到锚点几何（第一轮即当前），否则短对话一进来就高亮最后一轮。
  const scrollable = el.scrollHeight - el.clientHeight > BOTTOM_EPSILON_PX;
  if (scrollable && el.scrollHeight - el.scrollTop - el.clientHeight <= BOTTOM_EPSILON_PX) {
    next = props.items[props.items.length - 1].id;
  } else {
    for (const item of props.items) {
      const node = anchorOf(item.id);
      if (!node) continue;
      // 顺序即文档顺序：第一个尚未越过阈值的锚点之后的都不可能是「当前」
      if (node.getBoundingClientRect().top - containerTop > SPY_TOP_PX) break;
      next = item.id;
    }
  }
  if (next === selfActiveId.value) return;
  selfActiveId.value = next;
  emit("update:activeId", next);
}

function scheduleMeasure() {
  if (rafId !== null) return;
  if (typeof requestAnimationFrame !== "function") {
    measure();
    return;
  }
  rafId = requestAnimationFrame(() => {
    rafId = null;
    measure();
  });
}

function onScroll() {
  scheduleMeasure();
}

function unbind() {
  if (boundEl) boundEl.removeEventListener("scroll", onScroll);
  boundEl = null;
  observer?.disconnect();
  observer = null;
  if (rafId !== null && typeof cancelAnimationFrame === "function") {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
}

function bind() {
  unbind();
  const el = props.container;
  if (!el) return;
  boundEl = el;
  el.addEventListener("scroll", onScroll, { passive: true });
  // 容器高度变化（窗口缩放 / 面板拖拽）与内容增高（流式输出）都要重算当前轮；
  // 内容层通常是容器的唯一子元素，一并观察（元素盒不变也能收到内容尺寸变化）
  if (typeof ResizeObserver !== "undefined") {
    observer = new ResizeObserver(() => scheduleMeasure());
    observer.observe(el);
    const content = el.firstElementChild;
    if (content instanceof HTMLElement) observer.observe(content);
  }
  scheduleMeasure();
}

watch(() => props.container, bind, { immediate: true });
watch(
  () => props.items.map((item) => item.id).join("|"),
  () => scheduleMeasure(),
);
onBeforeUnmount(unbind);

/* ---------------- 跳转与选中 ---------------- */

function prefersReducedMotion() {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function scrollToAnchor(id: string) {
  const el = props.container;
  const node = anchorOf(id);
  if (!el || !node) return;
  const top = el.scrollTop + (node.getBoundingClientRect().top - el.getBoundingClientRect().top) - props.offset;
  const target = Math.max(0, top);
  if (typeof el.scrollTo === "function") {
    el.scrollTo({ top: target, behavior: prefersReducedMotion() ? "auto" : "smooth" });
    return;
  }
  el.scrollTop = target; // 老宿主 / 测试替身没有 scrollTo 时退回直赋值
}

function select(item: TurnRailItem, index: number) {
  selfActiveId.value = item.id;
  emit("update:activeId", item.id);
  emit("select", item.id, index);
  scrollToAnchor(item.id);
}

/* ---------------- 键盘：轨内上下移动即跳转 ---------------- */

function setButton(el: unknown, index: number) {
  buttons.value[index] = (el as HTMLElement | null) ?? null;
}

function onKeydown(event: KeyboardEvent) {
  const total = props.items.length;
  if (total === 0) return;
  let next = -1;
  if (event.key === "Home") next = 0;
  else if (event.key === "End") next = total - 1;
  else if (event.key === "ArrowUp") next = Math.max(0, activeIndex.value - 1);
  else if (event.key === "ArrowDown") next = Math.min(total - 1, activeIndex.value + 1);
  if (next < 0) return;
  event.preventDefault();
  const item = props.items[next];
  if (!item) return;
  select(item, next);
  buttons.value[next]?.focus();
}

/* ---------------- 预览卡 ---------------- */

const hoverId = ref("");
const focusId = ref("");
const previewId = computed(() => (props.preview ? hoverId.value || focusId.value : ""));
const previewItem = computed<TurnRailItem | null>(
  () => props.items.find((item) => item.id === previewId.value) ?? null,
);
const previewIndex = computed(() => props.items.findIndex((item) => item.id === previewId.value));
/** 预览卡顶边：相对轨根节点，跟随所属标记垂直居中（轨外渲染，避免被列表裁切） */
const previewTop = ref(0);

function syncPreviewTop() {
  const id = previewId.value;
  const root = rootRef.value;
  const button = buttons.value[previewIndex.value];
  if (!id || !root || !button) return;
  const anchor = button.getBoundingClientRect();
  const base = root.getBoundingClientRect();
  previewTop.value = anchor.top + anchor.height / 2 - base.top;
}

watch(previewId, async () => {
  // 预览卡是轨根节点的兄弟层，等 DOM 挂载后再量位置
  await nextTick();
  syncPreviewTop();
});

function onListScroll() {
  if (previewId.value) syncPreviewTop();
  syncScrollState();
  lastListScrollAt = Date.now();
}

/* ---------------- 轨内溢出：高度上限 + 滚动提示 + 当前轮跟随 ---------------- */

const listRef = ref<HTMLElement | null>(null);

/** 列表内联样式：仅在显式传 maxHeight 时覆盖 CSS 默认值（min(52vh, 320px)） */
const listStyle = computed(() => (props.maxHeight ? { maxHeight: props.maxHeight } : undefined));

/** 上/下缘是否还有未入视野的轮次（驱动渐隐遮罩） */
const canScrollUp = ref(false);
const canScrollDown = ref(false);

function syncScrollState() {
  const el = listRef.value;
  if (!el) {
    canScrollUp.value = false;
    canScrollDown.value = false;
    return;
  }
  canScrollUp.value = el.scrollTop > 1;
  canScrollDown.value = el.scrollTop + el.clientHeight < el.scrollHeight - 1;
}

/**
 * 列表尺寸观察：挂载瞬间 CSS 可能尚未应用（clientHeight == scrollHeight，误判为不可滚），
 * ResizeObserver 首次回调即校正；后续字体加载 / 胶囊高度变化也能自动重算。
 */
let listObserver: ResizeObserver | null = null;

function observeList() {
  listObserver?.disconnect();
  listObserver = null;
  const el = listRef.value;
  if (typeof ResizeObserver === "undefined" || !el) return;
  listObserver = new ResizeObserver(() => syncScrollState());
  listObserver.observe(el);
}

onMounted(() => {
  observeList();
  syncScrollState();
});

/**
 * 手动滚轨后的冷却窗口：窗口内 scroll-spy 不把轨拽回当前轮，
 * 用户正在轨内翻找时视图不被抢走；冷却结束由 trailing 定时器补一次跟随。
 */
const FOLLOW_COOLDOWN_MS = 1200;
let lastListScrollAt = 0;
let followTimer: ReturnType<typeof setTimeout> | null = null;

/** 把当前轮标记滚回轨的视窗内（已在视野内则不打扰） */
function followActive() {
  const el = listRef.value;
  const btn = buttons.value[activeIndex.value];
  if (!el || !btn) return;
  const elapsed = Date.now() - lastListScrollAt;
  if (elapsed < FOLLOW_COOLDOWN_MS) {
    // 冷却中：挂一个 trailing 跟随，避免连续滚动停下后轨仍停留在错位位置
    if (followTimer === null) {
      followTimer = setTimeout(() => {
        followTimer = null;
        followActive();
      }, FOLLOW_COOLDOWN_MS - elapsed);
    }
    return;
  }
  const margin = 4;
  const viewTop = el.scrollTop;
  const viewBottom = viewTop + el.clientHeight;
  // offsetParent 链：button → li → ol(relative)，offsetTop 相对列表成立
  const btnTop = btn.offsetTop;
  const btnBottom = btnTop + btn.offsetHeight;
  if (btnTop >= viewTop + margin && btnBottom <= viewBottom - margin) return;
  const target = btnTop < viewTop + margin ? btnTop - margin : btnBottom - el.clientHeight + margin;
  const top = Math.max(0, target);
  if (typeof el.scrollTo === "function") {
    el.scrollTo({ top, behavior: prefersReducedMotion() ? "auto" : "smooth" });
  } else {
    el.scrollTop = top; // 老宿主 / 测试替身没有 scrollTo 时退回直赋值
  }
}

watch(activeIndex, async () => {
  // 等本轮渲染落地（新轮次的 button ref 就位）再量几何
  await nextTick();
  followActive();
});

// 轮次增删 / 高度上限变化 / 轨从隐藏变为显示后，重算渐隐遮罩（列表可能重建，一并重挂观察）；
// 上限调小会把当前轮挤到视窗外，顺带补一次跟随
watch(
  () => [props.items.length, props.maxHeight, visible.value],
  async () => {
    await nextTick();
    observeList();
    syncScrollState();
    followActive();
  },
);

onBeforeUnmount(() => {
  listObserver?.disconnect();
  listObserver = null;
  if (followTimer !== null) {
    clearTimeout(followTimer);
    followTimer = null;
  }
});

/* ---------------- 对外能力 ---------------- */

defineExpose({
  /** 手动重算当前轮（宿主内容变化但未触发 scroll/resize 时调用） */
  measure,
  /** 跳到某轮（等价于点击该标记） */
  scrollTo: scrollToAnchor,
  /** 当前轮次 id */
  activeId,
});
</script>

<template>
  <nav
    v-if="visible"
    ref="rootRef"
    class="va-turn-rail"
    :class="{ 'va-turn-rail--floating': props.floating }"
    :aria-label="props.ariaLabel ?? t('turnRail.ariaLabel')"
    @keydown="onKeydown"
  >
    <div class="va-turn-rail__track" aria-hidden="true">
      <span class="va-turn-rail__track-fill" :style="{ transform: `scaleY(${progress})` }"></span>
    </div>

    <ol ref="listRef" class="va-turn-rail__list" :style="listStyle" @scroll.passive="onListScroll">
      <li v-for="(item, index) in props.items" :key="item.id" class="va-turn-rail__item">
        <button
          :ref="(el) => setButton(el, index)"
          type="button"
          class="va-turn-rail__dot"
          :class="[
            `va-turn-rail__dot--${item.role === 'assistant' ? 'assistant' : 'user'}`,
            {
              'va-turn-rail__dot--active': item.id === activeId,
              'va-turn-rail__dot--streaming': item.status === 'streaming',
              'va-turn-rail__dot--error': item.status === 'error',
            },
          ]"
          :aria-current="item.id === activeId ? 'true' : undefined"
          :aria-label="t('turnRail.jumpTo', { label: labelOf(item, index) })"
          @click="select(item, index)"
          @mouseenter="hoverId = item.id"
          @mouseleave="hoverId = ''"
          @focus="focusId = item.id"
          @blur="focusId = ''"
        >
          <span class="va-turn-rail__pip" aria-hidden="true"></span>
        </button>
      </li>
    </ol>

    <!-- 溢出渐隐：提示轨内还有更多轮次（不拦截点击与滚动） -->
    <span v-if="canScrollUp" class="va-turn-rail__fade va-turn-rail__fade--top" aria-hidden="true"></span>
    <span v-if="canScrollDown" class="va-turn-rail__fade va-turn-rail__fade--bottom" aria-hidden="true"></span>

    <div v-if="previewItem" class="va-turn-rail__preview" role="tooltip" :style="{ top: `${previewTop}px` }">
      <span class="va-turn-rail__preview-index">#{{ previewIndex + 1 }}</span>
      <span class="va-turn-rail__preview-text">{{ labelOf(previewItem, previewIndex) }}</span>
    </div>
  </nav>
</template>

<style src="./VaTurnRail.css"></style>
