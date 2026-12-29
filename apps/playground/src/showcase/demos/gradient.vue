<script setup lang="ts">
import { VaGradientFloor, VaGradientText } from "@vuagent/ui";
</script>

<template>
  <div class="col">
    <VaGradientText text="为 AI 产品而生的组件库" animated />
    <div class="floor">
      <VaGradientFloor :height="180" :position="0.4" />
    </div>
  </div>
</template>

<style scoped>
.col { display: grid; gap: 16px; }
.floor { position: relative; height: 180px; overflow: hidden; border-radius: var(--va-radius-s, 8px); }
</style>
