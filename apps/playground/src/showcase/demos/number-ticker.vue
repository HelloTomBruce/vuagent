<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import { VaNumberTicker } from "@vuagent/ui";

const value = ref(0);
let timer: ReturnType<typeof setInterval> | null = null;

onMounted(() => {
  setTimeout(() => (value.value = 128_460), 300);
  timer = setInterval(() => (value.value = Math.round(80_000 + Math.random() * 120_000)), 4000);
});

// 切换分类页会卸载 demo：不定时器会让它继续跑（dev 壳里反复进出会叠加）
onBeforeUnmount(() => {
  if (timer) clearInterval(timer);
});
</script>

<template>
  <div class="row">
    <VaNumberTicker :value="value" />
    <VaNumberTicker :value="value" :format="{ style: 'currency', currency: 'CNY' }" />
    <VaNumberTicker :value="value" :format="{ notation: 'compact', maximumFractionDigits: 1 }" />
  </div>
</template>

<style scoped>
.row {
  display: flex;
  flex-wrap: wrap;
  gap: 28px;
  align-items: baseline;
  font-size: 24px;
  font-weight: 700;
}
</style>
