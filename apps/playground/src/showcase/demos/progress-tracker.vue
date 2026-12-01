<script setup lang="ts">
import { VaProgressTracker, type TrackerStep } from "@vuagent/ui";

const steps: TrackerStep[] = [
  { label: "连接仓库" },
  { label: "拉取依赖" },
  { label: "运行测试" },
  { label: "部署" },
];
</script>

<template>
  <div class="col">
    <VaProgressTracker :steps="steps" :current="2" />
    <VaProgressTracker :steps="steps" :current="1" orientation="vertical" />
  </div>
</template>

<style scoped>
.col { display: grid; gap: 20px; max-width: 520px; }
</style>
