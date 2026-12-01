<script setup lang="ts">
import { VaSettingsBilling } from "@vuagent/ui";

const plans = [
  { id: "free", name: "Free", price: "¥0", features: ["本地使用", "5 个会话"], current: true },
  { id: "pro", name: "Pro", price: "¥99 / 月", features: ["无限会话", "团队协作", "审计日志"], recommended: true },
];
</script>

<template>
  <div class="wrap">
    <VaSettingsBilling title="设置与账单" :plans="plans">
      <template #usage><p>本月用量：12.4K / 32K tokens</p></template>
    </VaSettingsBilling>
  </div>
</template>

<style scoped>
.wrap { height: 340px; }
</style>
