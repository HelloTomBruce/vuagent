<script setup lang="ts">
import { computed } from "vue";
import type { ThinkingLoaderProps } from "./types";
import { useThinkingLoader } from "./useThinkingLoader";

const props = withDefaults(defineProps<ThinkingLoaderProps>(), {
  phases: undefined,
  interval: 1600,
  done: false,
  doneLabel: undefined,
  loop: false,
  size: "md",
});

const { current, doneLabel, maxPhaseChars } = useThinkingLoader(props);

const labelText = computed(() => (props.done ? doneLabel.value : current.value));
/** key 驱动阶段切换过渡；done 与轮播文案共用一条切换通道 */
const labelKey = computed(() => (props.done ? "__done" : current.value));
/** 最长文案定宽：轮播不再因文案长短变化引起胶囊宽度抖动（CJK 1 字 ≈ 1em） */
const labelStyle = computed(() => ({ minWidth: `${maxPhaseChars.value}em` }));
</script>

<template>
  <div class="va-think" :class="[`va-think--${props.size}`, { 'va-think--done': props.done }]" role="status">
    <span class="va-think__icon" aria-hidden="true">
      <svg v-if="props.done" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
        <path d="M5.5 12.5l4 4L18.5 8" />
      </svg>
      <span v-else class="va-think__spin" />
    </span>
    <span class="va-think__label" :style="labelStyle" aria-live="polite">
      <!-- 过渡时长由 CSS（--va-dur-1）驱动、Vue 自动探测；shine 无限动画放在内层
           span——若挂在过渡子节点自身，Vue 按 computed 时长等 animationend（永不
           触发）会滞留旧节点，被迫显式 :duration 硬编码绕过 token -->
      <Transition name="va-think-phase" mode="out-in">
        <span :key="labelKey" class="va-think__label-text">
          <span class="va-think__label-shine" :data-shine="!props.done || undefined">{{ labelText }}</span>
        </span>
      </Transition>
    </span>
  </div>
</template>

<style src="./VaThinkingLoader.css"></style>
