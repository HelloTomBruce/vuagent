<script setup lang="ts">
import { VaGradientBorder } from "@vuagent/ui";
</script>

<template>
  <!-- 2px 边宽 + 深底让渐变描边和流光更容易看清（默认 1px 偏细） -->
  <div class="row">
    <VaGradientBorder class="box" variant="running" :width="2" :speed="1200">流光边框（运行中）</VaGradientBorder>
    <VaGradientBorder class="box" variant="static" :width="2">静态双色描边</VaGradientBorder>
    <VaGradientBorder class="box box--tall" variant="running" :width="2" from="#1a7f4b" to="#2563eb">自定义端色</VaGradientBorder>
  </div>
</template>

<style scoped>
.row { display: flex; gap: 14px; flex-wrap: wrap; }
.box {
  width: 200px;
  height: 100px;
  display: grid;
  place-items: center;
  font-size: 12.5px;
  border-radius: var(--va-radius-m, 10px);
  color: var(--va-ink, #1a1917);
}
.box--tall { width: 140px; color: #f4f2ec; }
</style>
