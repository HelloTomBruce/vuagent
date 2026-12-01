<script setup lang="ts">
import { VaCompactBreakdown } from "@vuagent/ui";

const segments = [
  { label: "系统", value: 1200 },
  { label: "文件", value: 3300 },
  { label: "历史", value: 6800 },
  { label: "工具", value: 2100 },
];
</script>

<template>
  <VaCompactBreakdown :segments="segments" :total="32000" legend />
</template>
