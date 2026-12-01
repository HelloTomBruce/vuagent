<script setup lang="ts">
import { VaGradientBorder } from "@vuagent/ui";
</script>

<template>
  <div class="row">
    <VaGradientBorder class="box" variant="running">流光边框</VaGradientBorder>
    <VaGradientBorder class="box" variant="static">静态渐变边框</VaGradientBorder>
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
  border-radius: 12px;
}
</style>
