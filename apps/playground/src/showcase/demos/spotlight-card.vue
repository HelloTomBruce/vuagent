<script setup lang="ts">
import { VaSpotlightCard } from "@vuagent/ui";
</script>

<template>
  <div class="row">
    <VaSpotlightCard class="card">指针光斑 + 抬升</VaSpotlightCard>
    <VaSpotlightCard class="card" :glow="false">仅抬升，无光斑</VaSpotlightCard>
  </div>
</template>

<style scoped>
.row { display: flex; gap: 14px; flex-wrap: wrap; }
.card {
  width: 180px;
  height: 110px;
  display: grid;
  place-items: center;
  border-radius: 12px;
  border: 1px solid var(--va-edge, rgba(26, 25, 23, 0.12));
  background: var(--va-card, #fff);
  font-size: 12.5px;
  padding: 10px;
  text-align: center;
}
</style>
