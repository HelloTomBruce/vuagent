<script setup lang="ts">
import { ref } from "vue";
import { VaDateRangePicker, type DateRangePreset } from "@vuagent/ui";

const day = 86400000;
const now = Date.now();
const presets: DateRangePreset[] = [
  { id: "7d", label: "最近 7 天", from: now - 7 * day, to: now },
  { id: "30d", label: "最近 30 天", from: now - 30 * day, to: now },
];
const start = ref(now - 7 * day);
const end = ref(now);
</script>

<template>
  <div class="col">
    <VaDateRangePicker v-model:start="start" v-model:end="end" :presets="presets" />
    <p class="hint">{{ new Date(start).toLocaleDateString() }} → {{ new Date(end).toLocaleDateString() }}</p>
  </div>
</template>

<style scoped>
.col { display: grid; gap: 10px; justify-items: start; }
.hint { margin: 0; font-size: 12px; color: var(--va-muted, #6f6d66); }
</style>
