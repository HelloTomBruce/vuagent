<script setup lang="ts">
import { VaButton } from "../button";
import { computed } from "vue";
import type { ContextKind, ContextPart, ContextWindowProps } from "./types";
import { useContextWindow } from "./useContextWindow";
import { formatTokens } from "../../utils/format";
import { useVaCopy } from "../../locale";

const { t } = useVaCopy();

const props = withDefaults(defineProps<ContextWindowProps>(), {
  compacting: false,
  removable: true,
});

const emit = defineEmits<{ remove: [part: ContextPart]; compact: [] }>();

const { used, displayUsed, displayPercent, hasHistory, shrinking, widthOf, legendKinds } = useContextWindow(props);

/** 分段类型的本地化标签（顺序以 types.ts 的 CONTEXT_KIND_LABEL 为准） */
const kindLabel = computed<Record<ContextKind, string>>(() => ({
  system: t("contextWindow.kindSystem"),
  file: t("contextWindow.kindFile"),
  history: t("contextWindow.kindHistory"),
  tools: t("contextWindow.kindTools"),
}));
</script>

<template>
  <div class="va-ctx" :class="{ 'va-ctx--compacting': props.compacting }" role="img" :aria-label="t('contextWindow.usage', { used: formatTokens(used), capacity: formatTokens(props.capacity) })">
    <header class="va-ctx__head">
      <span class="va-ctx__used">
        <strong>{{ formatTokens(displayUsed) }}</strong> / {{ formatTokens(props.capacity) }}
      </span>
      <span class="va-ctx__pct">{{ Math.round(displayPercent) }}%</span>
      <VaButton size="sm" class="va-ctx__compact"
       
        type="button"
        :disabled="props.compacting || !hasHistory"
        @click="emit('compact')"
      >
        {{ props.compacting ? t('contextWindow.compacting') : t('contextWindow.compact') }}
      </VaButton>
    </header>

    <div class="va-ctx__bar" aria-hidden="true">
      <div
        v-for="p in props.parts"
        :key="p.id"
        class="va-ctx__cell"
        :data-kind="p.kind"
        :data-shrink="shrinking(p) || undefined"
        :style="{ width: widthOf(p) }"
        tabindex="0"
      >
        <button
          v-if="props.removable && p.kind === 'file'"
          class="va-ctx__remove"
          type="button"
          :aria-label="t('contextWindow.remove', { name: p.label })"
          @click.stop="emit('remove', p)"
          @keydown.enter.stop="emit('remove', p)"
        >×</button>
        <span class="va-ctx__tip">
          <strong>{{ p.label }}</strong>
          <em>{{ kindLabel[p.kind] }} · {{ formatTokens(p.tokens) }} tokens</em>
        </span>
      </div>
    </div>

    <footer class="va-ctx__legend">
      <span v-for="k in legendKinds" :key="k" class="va-ctx__legend-item">
        <i :data-kind="k" />{{ kindLabel[k] }}
      </span>
    </footer>
  </div>
</template>

<style src="./VaContextWindow.css"></style>
