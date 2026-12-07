<script setup lang="ts">
/**
 * VaScrollFollow：滚动跟随容器（贴底跟随 / 上翻暂停 / 回底收敛）
 *
 * 为什么要有这个组件：贴底跟随此前散落三处——`useStickToBottom`（消息流用）、
 * `useTerminalLog` 自写一套（阈值 32 + smooth）、以及各宿主自己手绑
 * `scroll/wheel/touchmove/keydown`（漏绑一个，用户上翻就会退化成「被拽回底部」）。
 * 本组件把「DOM 适配 + 事件绑定 + 内容增长观察 + expose/emit 契约」收敛到一处，
 * 跟随状态机仍由 headless 的 `useStickToBottom` 承担（虚拟列表等自定义 DOM 可继续直接用）。
 *
 * 职责边界：
 * - **只管滚动**：不做「回到底部」按钮等产品 chrome——需要时用插槽作用域
 *   `v-slot="{ isPinned, scrollToBottom }"` 自行渲染；
 * - 不管分页/懒加载（滚动事件里按需取 `el` 自行判断）；
 * - 默认视觉中性：仅 `overflow` 与 `min-height:0`，内边距/间距由消费方覆盖。
 */
import { onBeforeUnmount, onMounted, useTemplateRef, watch } from "vue";
import { useStickToBottom } from "../../composables/useStickToBottom";
import type { ScrollFollowEvents, ScrollFollowProps, ScrollFollowSlotScope } from "./types";

defineOptions({ inheritAttrs: false });

const props = withDefaults(defineProps<ScrollFollowProps>(), {
  threshold: 64,
  maxHeight: undefined,
  autoFollow: true,
  behavior: "auto",
});

const emit = defineEmits<ScrollFollowEvents>();

defineSlots<{ default?: (scope: ScrollFollowSlotScope) => unknown }>();

const scrollEl = useTemplateRef<HTMLElement>("scroll");
const contentEl = useTemplateRef<HTMLElement>("content");

const { isPinned, onScroll, onUserScrollIntent, scrollToBottom } = useStickToBottom(scrollEl, {
  threshold: props.threshold,
  behavior: props.behavior,
});

watch(isPinned, (pinned) => emit("update:pinned", pinned));

/**
 * 内容高度增长 → 钉底态下跟随。
 * 用 ResizeObserver 观察内容包裹层（而非各消费方手写 watch）：流式正文原地增长、
 * 历史一次性渲染、`content-visibility` 行物化、字体/图片迟到都统一覆盖。
 * 无 RO 环境（SSR/老浏览器/单测）降级为「挂载后到底」，不影响 SSR 渲染。
 */
let contentObserver: ResizeObserver | undefined;

onMounted(() => {
  if (!props.autoFollow) return;
  if (typeof ResizeObserver === "function" && contentEl.value) {
    contentObserver = new ResizeObserver(() => {
      if (isPinned.value) scrollToBottom();
    });
    contentObserver.observe(contentEl.value);
  } else {
    scrollToBottom({ force: true });
  }
});

onBeforeUnmount(() => {
  contentObserver?.disconnect();
  contentObserver = undefined;
});

defineExpose({
  scrollToBottom,
  isPinned,
  /** 滚动容器元素（跳转轨定位/外部监听；经 expose 代理解包为元素本身） */
  el: scrollEl,
});
</script>

<template>
  <div
    ref="scroll"
    class="va-scroll-follow"
    :style="props.maxHeight !== undefined ? { maxHeight: `${props.maxHeight}px` } : undefined"
    v-bind="$attrs"
    @scroll.passive="onScroll"
    @wheel.passive="onUserScrollIntent"
    @touchmove.passive="onUserScrollIntent"
    @keydown="onUserScrollIntent"
  >
    <div ref="content" class="va-scroll-follow__content">
      <slot :is-pinned="isPinned" :scroll-to-bottom="scrollToBottom" />
    </div>
  </div>
</template>

<style src="./VaScrollFollow.css"></style>
