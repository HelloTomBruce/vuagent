<script setup lang="ts">
import { ref, watch } from "vue";
import type { TerminalLogEvents, TerminalLogProps } from "./types";
import { useTerminalLog } from "./useTerminalLog";
import { useCopyable } from "../../composables/useCopyable";
import { VaScrollFollow } from "../scroll-follow/index.js";
import { useVaCopy } from "../../locale";

const { t } = useVaCopy();

const props = withDefaults(defineProps<TerminalLogProps>(), { autoScroll: true });

const emit = defineEmits<TerminalLogEvents>();

const { rows, spans, plainText } = useTerminalLog(props);

/** 终端输出用平滑滚动（尊重 reduced-motion）；平滑为一次性，不参与逐帧收敛 */
const scrollBehavior: ScrollBehavior =
  typeof window !== "undefined" &&
  (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false)
    ? "auto"
    : "smooth";

/** 行级复制：每次点击目标不同，复制状态共用一个 copiedIdx */
const copiedIdx = ref<number | null>(null);
const { copied, copy } = useCopyable(() => (copiedIdx.value !== null ? plainText(copiedIdx.value) : ""));
watch(copied, (v) => {
  if (v && copiedIdx.value !== null) emit("copy", plainText(copiedIdx.value));
});

function copyRow(i: number, e: Event) {
  e.stopPropagation();
  copiedIdx.value = i;
  copy();
}

const spanStyle = (fg?: string, bg?: string) => ({
  color: fg,
  backgroundColor: bg,
});
</script>

<template>
  <figure class="va-term">
    <header class="va-term__head">
      <span class="va-term__dots" aria-hidden="true"><i /><i /><i /></span>
      <span class="va-term__title">{{ props.title ?? "terminal" }}</span>
      <span class="va-term__spacer" />
      <span v-if="rows.length" class="va-term__count">{{ t('terminalLog.lineCount', { count: rows.length }) }}</span>
    </header>

    <VaScrollFollow
      class="va-term__body"
      :class="{ 'va-term__body--scroll': props.maxHeight }"
      :max-height="props.maxHeight"
      :auto-follow="props.autoScroll"
      :behavior="scrollBehavior"
      tabindex="0"
      role="log"
      :aria-label="t('terminalLog.outputLabel', { title: props.title ?? t('terminalLog.defaultTitle') })"
    >
      <p v-if="!rows.length" class="va-term__empty">{{ t('terminalLog.waiting') }}</p>
      <div
        v-for="(row, i) in rows"
        :key="row.id"
        class="va-term__row"
        :data-kind="row.kind ?? 'out'"
      >
        <span v-if="props.showLineNumbers" class="va-term__no" aria-hidden="true">{{ i + 1 }}</span>
        <code class="va-term__code">
          <span
            v-for="(seg, si) in spans[i]"
            :key="si"
            :style="spanStyle(seg.color, seg.bgColor)"
            :class="{ 'va-term__b': seg.bold, 'va-term__i': seg.italic, 'va-term__u': seg.underline, 'va-term__dim': seg.dim }"
          >{{ seg.text }}</span>
        </code>
        <button
          class="va-term__copy"
          type="button"
          :aria-label="copied && copiedIdx === i ? t('terminalLog.copiedLine', { line: i + 1 }) : t('terminalLog.copyLine', { line: i + 1 })"
          @click="copyRow(i, $event)"
        >
          <!-- .va-copy 交叉结构（TASK-106 标准）：⧉→✓ 120ms 交叉 + spring 微弹 -->
          <span class="va-copy" :class="{ 'va-copy--done': copied && copiedIdx === i }" aria-hidden="true">
            <span class="va-copy__idle">⧉</span>
            <span class="va-copy__done">✓</span>
          </span>
        </button>
      </div>
    </VaScrollFollow>
  </figure>
</template>

<style src="./VaTerminalLog.css"></style>
