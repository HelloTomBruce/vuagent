<script setup lang="ts">
import { ref } from "vue";
import { VaSelect, type SelectOption } from "@vuagent/ui";

const options: SelectOption[] = [
  { value: "fast", label: "快速模型", description: "低延迟，适合草稿" },
  { value: "deep", label: "深度模型", description: "高质量推理" },
  { value: "vision", label: "视觉模型", group: "多模态" },
];
const single = ref("fast");
const multi = ref<string[]>(["fast", "deep"]);
</script>

<template>
  <div class="row">
    <VaSelect v-model="single" :options="options" placeholder="单选" />
    <VaSelect v-model="multi" :options="options" multiple placeholder="多选" />
    <VaSelect :options="options" placeholder="可搜索" searchable />
  </div>
</template>

<style scoped>
.row { display: flex; flex-wrap: wrap; gap: 10px; }
</style>
