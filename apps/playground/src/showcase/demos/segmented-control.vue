<script setup lang="ts">
import { ref } from "vue";
import { VaSegmentedControl } from "@vuagent/ui";

const view = ref("all");
const options = [
  { value: "all", label: "全部 22" },
  { value: "free", label: "免费 22" },
  { value: "pro", label: "Pro 0" },
];
</script>

<template>
  <div class="col">
    <VaSegmentedControl v-model="view" :options="options" aria-label="筛选视图" />
    <VaSegmentedControl v-model="view" :options="options" size="sm" full-width aria-label="等分" />
    <p class="hint">当前：{{ view }}</p>
  </div>
</template>

<style scoped>
.col { display: grid; gap: 10px; max-width: 420px; }
.hint { margin: 0; font-size: 12px; color: var(--va-muted, #6f6d66); }
</style>
