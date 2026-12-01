<script setup lang="ts">
import { VaScrimEdge } from "@vuagent/ui";
</script>

<template>
  <div class="box">
    <div class="scroll">
      <p v-for="i in 12" :key="i">第 {{ i }} 行内容，滚动时上下边缘渐隐。</p>
    </div>
    <VaScrimEdge direction="top" :height="48" />
  </div>
</template>

<style scoped>
.box { position: relative; max-width: 380px; border: 1px solid var(--va-edge, rgba(26, 25, 23, 0.12)); border-radius: 8px; overflow: hidden; }
.scroll { max-height: 160px; overflow-y: auto; padding: 12px; font-size: 12.5px; }
.scroll p { margin: 0 0 8px; }
</style>
