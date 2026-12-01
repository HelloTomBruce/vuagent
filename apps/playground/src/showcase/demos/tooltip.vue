<script setup lang="ts">
import { VaButton, VaTooltip } from "@vuagent/ui";
</script>

<template>
  <div class="row">
    <VaTooltip content="提交到暂存区" placement="top">
      <VaButton size="sm" variant="secondary">悬停我</VaButton>
    </VaTooltip>
    <VaTooltip content="当前使用 GPT-4o-mini" placement="bottom">
      <span class="dot">?</span>
    </VaTooltip>
  </div>
</template>

<style scoped>
.row { display: flex; gap: 14px; align-items: center; }
.dot {
  display: inline-grid;
  place-items: center;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  border: 1px solid var(--va-edge, rgba(26, 25, 23, 0.12));
  font-size: 12px;
  cursor: help;
}
</style>
