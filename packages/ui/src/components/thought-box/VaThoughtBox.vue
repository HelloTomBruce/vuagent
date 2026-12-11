<script setup lang="ts">
import { computed } from "vue";
import { Brain, CheckCircle2, ChevronDown } from "@lucide/vue";
import type { ThoughtBoxEvents, ThoughtBoxProps } from "./types";
import { useVaCopy } from "../../locale";

const { t } = useVaCopy();

const props = withDefaults(defineProps<ThoughtBoxProps>(), {
  thought: "",
  expanded: true,
  duration: undefined,
  streaming: false,
  summaryMode: false,
  toolCount: 0,
});

const emit = defineEmits<ThoughtBoxEvents>();

const isExpanded = computed({
  get: () => props.expanded,
  set: (val) => {
    emit("update:expanded", val);
    emit("toggle", val);
  },
});

function toggleExpanded() {
  isExpanded.value = !isExpanded.value;
}

function expandFromSummary() {
  emit("update:summaryMode", false);
  emit("update:expanded", true);
  emit("toggle", true);
}
</script>

<template>
  <!-- 1. 摘要条展示模式 -->
  <button
    v-if="props.summaryMode"
    class="va-thought-box__summary va-fade-in"
    type="button"
    :title="t('thoughtBox.expandDetails')"
    @click="expandFromSummary"
  >
    <CheckCircle2 :size="14" class="va-thought-box__summary-icon" />
    <span>
      {{ t("thoughtBox.completed") }}<template v-if="props.duration != null"> · {{ t("thoughtBox.duration", { duration: props.duration }) }}</template><template v-if="props.toolCount"> · {{ t("thoughtBox.toolCalls", { count: props.toolCount }) }}</template>
    </span>
    <ChevronDown :size="13" class="va-thought-box__summary-chevron" />
  </button>

  <!-- 2. 详细思考展开盒 -->
  <div v-else class="va-thought-box" :class="{ 'va-thought-box--open': isExpanded }">
    <div class="va-thought-box__header" @click="toggleExpanded">
      <div class="va-thought-box__title">
        <Brain :size="15" :class="{ 'va-thought-box__pulse-icon': props.streaming }" />
        <span>{{ t("thoughtBox.title") }}</span>
        <span v-if="props.duration != null" class="va-thought-box__duration">· {{ t("thoughtBox.duration", { duration: props.duration }) }}</span>
        <span v-else-if="props.streaming" class="va-thought-box__duration">· {{ t("thoughtBox.thinking") }}</span>
      </div>
      <button class="va-thought-box__btn" type="button" :aria-expanded="isExpanded" @click.stop="toggleExpanded">
        {{ isExpanded ? t("thoughtBox.collapse") : t("thoughtBox.expand") }}
        <ChevronDown :size="13" class="va-thought-box__btn-chev" />
      </button>
    </div>

    <div class="va-thought-box__body" :aria-hidden="!isExpanded || undefined" :inert="!isExpanded || undefined">
      <div class="va-thought-box__inner">
        <div class="va-thought-box__content">
          <slot>
            {{ props.thought || (props.streaming ? t("thoughtBox.streamingPlaceholder") : t("thoughtBox.empty")) }}
          </slot>
        </div>
      </div>
    </div>
  </div>
</template>

<style src="./VaThoughtBox.css"></style>
