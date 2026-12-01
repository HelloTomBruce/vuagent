<script setup lang="ts">
import { VaTextReveal } from "@vuagent/ui";
</script>

<template>
  <div class="col">
    <VaTextReveal text="为 AI 产品而生的 Agent Ops 组件库" as="h2" :stagger="60" />
    <VaTextReveal text="逐词浮现，逐字也可以。" by="char" :stagger="30" />
  </div>
</template>

<style scoped>
.col { display: grid; gap: 14px; }
</style>
