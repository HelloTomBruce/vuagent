<script setup lang="ts">
import { VaMetricChart } from "@vuagent/ui";

const series = [
  { label: "周一", value: 820 },
  { label: "周二", value: 932 },
  { label: "周三", value: 901 },
  { label: "周四", value: 1034 },
  { label: "周五", value: 1120 },
  { label: "周六", value: 780 },
  { label: "周日", value: 690 },
];
</script>

<template>
  <div class="col">
    <VaMetricChart title="周会话趋势" unit="次" :series="series" chart-type="line" />
    <VaMetricChart title="周会话分布" unit="次" :series="series" chart-type="bar" />
  </div>
</template>

<style scoped>
.col { display: grid; gap: 16px; }
</style>
