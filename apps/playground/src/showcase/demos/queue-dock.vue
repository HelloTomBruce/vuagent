<script setup lang="ts">
import { VaQueueDock, type QueueItem } from "@vuagent/ui";

const items: QueueItem[] = [
  { id: "q1", text: "整理 README 的组件导航" },
  { id: "q2", text: "为 approval-card 补暗色对比度" },
  { id: "q3", text: "运行全量测试" },
];
</script>

<template>
  <VaQueueDock :items="items" />
</template>
