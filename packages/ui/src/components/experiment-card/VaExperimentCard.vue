<script setup lang="ts">
import { VaButton } from "../button";
import { computed } from "vue";
import type { ExperimentCardEvents, ExperimentCardProps } from "./types";
import { useNow } from "../../composables/useNow";
import { useVaCopy } from "../../locale";

const { t } = useVaCopy();

const props = defineProps<ExperimentCardProps>();

const emit = defineEmits<ExperimentCardEvents>();

const running = computed(() => props.status === "running" || props.status === undefined);
const alive = computed(() => running.value && props.startedAt !== undefined);
const now = useNow(1000, alive);

const fmt = (v: number, f?: Intl.NumberFormatOptions) =>
  v.toLocaleString("en-US", f ?? { maximumFractionDigits: 2 });

/** 胜者：显式标记优先，否则取 value 最大 */
const winnerId = computed(() => {
  const explicit = props.variants.find((v) => v.winner);
  if (explicit) return explicit.id;
  if (running.value || props.variants.length < 2) return undefined;
  return [...props.variants].sort((a, b) => b.value - a.value)[0]!.id;
});

const threshold = computed(() => props.confidenceThreshold ?? 0.95);
const concluded = computed(() => !running.value && props.confidence !== undefined && props.confidence >= threshold.value);

const verdict = computed(() => {
  const w = props.variants.find((v) => v.id === winnerId.value);
  if (!w || running.value) return null;
  if (props.confidence !== undefined && props.confidence < threshold.value) {
    return t("experimentCard.insignificant");
  }
  const delta = w.delta !== undefined ? t("experimentCard.winDelta", { pct: Math.round(w.delta * 100) }) : "";
  return t("experimentCard.wins", { name: w.name, delta });
});

const elapsed = computed(() => {
  if (!running.value || props.startedAt === undefined) return null;
  const ms = Math.max(0, now.value - props.startedAt);
  const m = Math.floor(ms / 60_000);
  return m < 60
    ? t("experimentCard.minutes", { min: m })
    : t("experimentCard.hoursMinutes", { hours: Math.floor(m / 60), minutes: m % 60 });
});
</script>

<template>
  <section class="va-exp" :data-status="props.status ?? 'running'">
    <header class="va-exp__head">
      <span class="va-exp__title">{{ props.title }}</span>
      <span class="va-exp__status" :data-status="props.status ?? 'running'" role="status">
        {{ running ? t("experimentCard.running") : props.status === "error" ? t("experimentCard.aborted") : t("experimentCard.completed") }}
      </span>
      <span v-if="elapsed" class="va-exp__time">{{ t("experimentCard.elapsed", { elapsed }) }}</span>
      <span class="va-exp__spacer" />
      <VaButton variant="ghost" size="sm" class="va-exp__op"
        v-if="running"
       
        type="button"
        @click="emit('stop')"
      >{{ t("experimentCard.stop") }}</VaButton>
      <VaButton variant="ghost" size="sm" class="va-exp__op"
        v-else
       
        type="button"
        @click="emit('reopen')"
      >{{ t("experimentCard.restart") }}</VaButton>
    </header>

    <div class="va-exp__grid" role="list" :aria-label="t('experimentCard.compareAria', { metric: props.metric })">
      <div
        v-for="v in props.variants"
        :key="v.id"
        class="va-exp__variant"
        :data-winner="v.id === winnerId"
        role="listitem"
      >
        <span class="va-exp__name">{{ v.name }}<em v-if="v.id === winnerId" class="va-exp__crown" :aria-label="t('experimentCard.winner')">✓</em></span>
        <strong class="va-exp__value">{{ fmt(v.value, v.format) }}</strong>
        <span v-if="v.delta !== undefined" class="va-exp__delta">+{{ Math.round(v.delta * 100) }}%</span>
        <span class="va-exp__metric">{{ props.metric }}</span>
      </div>
    </div>

    <footer v-if="props.confidence !== undefined" class="va-exp__foot">
      <div class="va-exp__conf" aria-hidden="true">
        <span class="va-exp__conf-bar">
          <span class="va-exp__conf-fill" :data-enough="concluded" :style="{ width: `${Math.min(100, props.confidence * 100)}%` }" />
        </span>
        <span class="va-exp__conf-text">{{ t("experimentCard.confidence", { confidence: Math.round(props.confidence * 100), threshold: Math.round(threshold * 100) }) }}</span>
      </div>
      <p v-if="verdict" class="va-exp__verdict" :data-enough="concluded" role="status">{{ verdict }}</p>
    </footer>
  </section>
</template>

<style src="./VaExperimentCard.css"></style>
