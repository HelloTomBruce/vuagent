<script setup lang="ts">
import { computed } from "vue";
import type { AgentRunProps } from "./types";
import { formatMs } from "../../utils/format";
import { useVaCopy } from "../../locale";

const { t } = useVaCopy();

const props = defineProps<AgentRunProps>();

const STATUS_TEXT = computed(() => ({
  running: t("agentRun.running"),
  success: t("agentRun.completed"),
  error: t("agentRun.failed"),
}));
</script>

<template>
  <section class="va-run" :class="{ 'va-run--compact': props.compact }">
    <header class="va-run__head">
      <span class="va-run__title">{{ props.title ?? t("agentRun.defaultTitle") }}</span>
      <span
        v-if="props.status"
        class="va-run__status"
        :data-status="props.status"
        role="status"
      >{{ props.statusLabel ?? STATUS_TEXT[props.status] }}</span>
      <span class="va-run__spacer" />
      <span v-if="props.duration !== undefined" class="va-run__time">{{ formatMs(props.duration) }}</span>
      <div v-if="$slots.actions" class="va-run__actions"><slot name="actions" /></div>
    </header>

    <div class="va-run__grid">
      <section class="va-run__col va-run__col--plan va-enter-up" :aria-label="t('agentRun.plan')">
        <h3 class="va-run__col-title">{{ t("agentRun.plan") }}</h3>
        <slot name="plan" />
      </section>
      <section class="va-run__col va-run__col--stream va-enter-up" :aria-label="t('agentRun.stream')">
        <h3 class="va-run__col-title">{{ t("agentRun.stream") }}</h3>
        <slot />
      </section>
      <section class="va-run__col va-run__col--aside va-enter-up" :aria-label="t('agentRun.context')">
        <h3 class="va-run__col-title">{{ t("agentRun.context") }}</h3>
        <slot name="aside" />
      </section>
    </div>
  </section>
</template>

<style src="./VaAgentRun.css"></style>
