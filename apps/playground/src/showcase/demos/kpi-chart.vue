<script setup lang="ts">
import { VaKpiChart } from "@vuagent/ui";
</script>

<template>
  <div class="row">
    <VaKpiChart label="周活跃会话" :value="1284" :delta="12.4" delta-label="较上周" :series="[820, 932, 901, 1034, 1120, 1180, 1284]" />
    <VaKpiChart label="平均延迟" :value="186" unit="ms" :delta="-8.2" delta-label="较上周" invert-delta :series="[260, 240, 230, 214, 205, 196, 186]" />
  </div>
</template>

<style scoped>
.row { display: flex; gap: 14px; flex-wrap: wrap; }
</style>
