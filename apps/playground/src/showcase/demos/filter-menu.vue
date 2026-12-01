<script setup lang="ts">
import { ref } from "vue";
import { VaFilterMenu, type FilterGroup, type FilterValue } from "@vuagent/ui";

const groups: FilterGroup[] = [
  {
    id: "status",
    label: "状态",
    type: "checkbox",
    options: [
      { value: "running", label: "进行中" },
      { value: "done", label: "已完成" },
      { value: "error", label: "失败" },
    ],
  },
  {
    id: "agent",
    label: "Agent",
    type: "radio",
    options: [
      { value: "docs", label: "docs-agent" },
      { value: "ui", label: "ui-agent" },
    ],
  },
];
const value = ref<FilterValue>({});
</script>

<template>
  <div class="col">
    <VaFilterMenu v-model="value" :groups="groups" trigger-label="筛选" />
    <pre class="out">{{ JSON.stringify(value, null, 2) }}</pre>
  </div>
</template>

<style scoped>
.col { display: grid; gap: 10px; justify-items: start; }
.out { margin: 0; font-size: 11.5px; color: var(--va-muted, #6f6d66); }
</style>
