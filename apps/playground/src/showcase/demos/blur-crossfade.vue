<script setup lang="ts">
import { ref } from "vue";
import { VaBlurCrossfade } from "@vuagent/ui";

const target = ref("running");
</script>

<template>
  <div class="col">
    <div class="row">
      <button type="button" @click="target = 'running'">运行中</button>
      <button type="button" @click="target = 'done'">已完成</button>
      <button type="button" @click="target = 'error'">失败</button>
    </div>
    <VaBlurCrossfade :target="target" class="stage">
      <p v-if="target === 'running'">正在执行 3/4 步…</p>
      <p v-else-if="target === 'done'">全部完成 ✓</p>
      <p v-else>构建失败，已回滚</p>
    </VaBlurCrossfade>
  </div>
</template>

<style scoped>
.col { display: grid; gap: 10px; }
.row { display: flex; gap: 8px; }
.stage { font-size: 14px; }
</style>
