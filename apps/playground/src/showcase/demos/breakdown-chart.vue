<script setup lang="ts">
import { VaBreakdownChart } from "@vuagent/ui";

const items = [
  { label: "快 token", value: 6200 },
  { label: "慢 token", value: 3100 },
  { label: "工具调用", value: 1800 },
  { label: "图片", value: 640 },
];
</script>

<template>
  <VaBreakdownChart :items="items" unit="tokens" />
</template>
