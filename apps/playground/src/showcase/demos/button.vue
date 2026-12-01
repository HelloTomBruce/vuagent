<script setup lang="ts">
import { VaButton } from "@vuagent/ui";
</script>

<template>
  <div class="row">
    <VaButton>主要</VaButton>
    <VaButton variant="secondary">次要</VaButton>
    <VaButton variant="ghost">幽灵</VaButton>
    <VaButton variant="destructive">删除</VaButton>
    <VaButton loading>加载</VaButton>
    <VaButton disabled>禁用</VaButton>
    <VaButton size="sm">小</VaButton>
    <VaButton size="lg">大</VaButton>
  </div>
</template>

<style scoped>
.row {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
}
</style>
