<script setup lang="ts">
import { ref } from "vue";
import { VaButton, VaTextReveal } from "@vuagent/ui";

const seed = ref(0);

/** once=true 只在首次进视口播；展示壳里要能反复看，用 key 重挂重播 */
function replay() {
  seed.value++;
}
</script>

<template>
  <div class="col">
    <VaTextReveal :key="`w-${seed}`" text="为 AI 产品而生的 Agent Ops 组件库" as="h2" :stagger="60" />
    <VaTextReveal :key="`c-${seed}`" text="逐词浮现，逐字也可以。" by="char" :stagger="30" />
    <VaButton size="sm" variant="secondary" @click="replay">重播</VaButton>
  </div>
</template>

<style scoped>
.col { display: grid; gap: 14px; justify-items: start; }
</style>
