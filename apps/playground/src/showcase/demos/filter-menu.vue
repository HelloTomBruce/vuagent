<script setup lang="ts">
import { computed, ref } from "vue";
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
const summary = computed(() => {
  const parts: string[] = [];
  for (const g of groups) {
    const v = value.value[g.id];
    const picked = Array.isArray(v) ? v : v ? [v] : [];
    if (!picked.length) continue;
    const labels = picked.map((id) => g.options.find((o) => o.value === id)?.label ?? id);
    parts.push(`${g.label}: ${labels.join("、")}`);
  }
  return parts.length ? parts.join(" · ") : "（未选择）";
});
</script>

<template>
  <div class="stage">
    <div class="bar">
      <p class="hint">当前筛选：{{ summary }}</p>
      <VaFilterMenu v-model="value" :groups="groups" trigger-label="筛选" />
    </div>
  </div>
</template>

<style scoped>
.stage { min-height: 320px; }
.bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: min(100%, 420px);
}
.hint {
  margin: 0;
  font-size: 12px;
  color: var(--va-muted, #6f6d66);
  line-height: 1.5;
}
</style>
