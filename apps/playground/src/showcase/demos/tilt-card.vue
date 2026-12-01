<script setup lang="ts">
import { VaTiltCard } from "@vuagent/ui";
</script>

<template>
  <div class="row">
    <VaTiltCard class="card">悬停：3D 倾斜 + 光斑</VaTiltCard>
    <VaTiltCard class="card" :glare="false" :zoom="false">无光斑 / 无缩放</VaTiltCard>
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
  text-align: center;
  padding: 10px;
}
</style>
