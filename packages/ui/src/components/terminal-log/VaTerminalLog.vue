<script setup lang="ts">
import { ref, watch } from "vue";
import { ChevronDown } from "@lucide/vue";
import type { TerminalLogEvents, TerminalLogProps } from "./types";
import { useTerminalLog } from "./useTerminalLog";
import { useCopyable } from "../../composables/useCopyable";
import { VaScrollFollow } from "../scroll-follow/index.js";
import { useVaCopy } from "../../locale";

const { t } = useVaCopy();

const props = withDefaults(defineProps<TerminalLogProps>(), {
  autoScroll: true,
  collapsible: false,
  defaultExpanded: undefined,
  status: undefined,
});

const emit = defineEmits<TerminalLogEvents>();

const { rows, spans, plainText } = useTerminalLog(props);

/**
 * 折叠状态（对齐 VaThoughtBox 语义）：完成即收起、error 保持展开。
 * 初始推导与 watch 均以 collapsible 为前提——非折叠模式下正文恒可见
 * （status="done" 且 collapsible=false 时绝不能藏内容，评审 Required 回归）。
 * status 由宿主随执行阶段更新——running→done 转换触发自动折叠（用户手动展开后
 * 仍会被后续 status 变化覆盖，属可接受的最小实现）。
 */
const expanded = ref(
  props.collapsible ? (props.defaultExpanded ?? props.status !== "done") : true
);
watch(
  () => props.status,
  (status) => {
    if (!props.collapsible || !status) return;
    expanded.value = status === "error";
  }
);
function toggleExpanded() {
  if (!props.collapsible) return;
  expanded.value = !expanded.value;
}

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
  <figure class="va-term" :class="{ 'va-term--error': props.status === 'error' }">
    <header
      class="va-term__head"
      :class="{ 'va-term__head--collapsible': props.collapsible }"
      :role="props.collapsible ? 'button' : undefined"
      :tabindex="props.collapsible ? 0 : undefined"
      :aria-expanded="props.collapsible ? expanded : undefined"
      @click="toggleExpanded"
      @keydown.enter.prevent="toggleExpanded"
      @keydown.space.prevent="toggleExpanded"
    >
      <span class="va-term__dots" aria-hidden="true"><i /><i /><i /></span>
      <span class="va-term__title">{{ props.title ?? "terminal" }}</span>
      <span class="va-term__spacer" />
      <span v-if="rows.length" class="va-term__count">{{ t('terminalLog.lineCount', { count: rows.length }) }}</span>
      <ChevronDown
        v-if="props.collapsible"
        :size="13"
        class="va-term__chevron"
        :class="{ 'va-term__chevron--open': expanded }"
        aria-hidden="true"
      />
    </header>

    <VaScrollFollow
      v-show="expanded"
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
