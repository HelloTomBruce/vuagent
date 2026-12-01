<script setup lang="ts">
import { VaGridBackground } from "@vuagent/ui";
</script>

<template>
  <div class="box">
    <VaGridBackground :size="28" :speed="24" direction="diagonal" :fade="0.6" />
    <p class="label">网格背景（缓慢流动）</p>
  </div>
</template>

<style scoped>
.box { position: relative; height: 180px; overflow: hidden; border-radius: 8px; }
.label { position: absolute; inset: 0; display: grid; place-items: center; margin: 0; font-size: 13px; }
</style>
