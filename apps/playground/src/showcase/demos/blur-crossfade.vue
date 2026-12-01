<script setup lang="ts">
import { ref } from "vue";
import { VaBlurCrossfade, VaSegmentedControl } from "@vuagent/ui";

const target = ref("running");
const options = [
  { value: "running", label: "运行中" },
  { value: "done", label: "已完成" },
  { value: "error", label: "失败" },
];
</script>

<template>
  <!-- target 变化 → key 变化 → pane 重挂 → blur-in 动画（300ms，留意看切换瞬间的模糊浮现） -->
  <div class="col">
    <VaSegmentedControl v-model="target" :options="options" aria-label="切换状态" />
    <VaBlurCrossfade :target="target" class="stage">
      <p v-if="target === 'running'">正在执行 3/4 步…</p>
      <p v-else-if="target === 'done'">全部完成 ✓</p>
      <p v-else>构建失败，已回滚</p>
    </VaBlurCrossfade>
  </div>
</template>

<style scoped>
.col { display: grid; gap: 12px; max-width: 360px; }
.stage { min-height: 44px; display: grid; align-items: center; font-size: 14px; }
</style>
