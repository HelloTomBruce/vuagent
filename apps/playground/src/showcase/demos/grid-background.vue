<script setup lang="ts">
import { VaGridBackground } from "@vuagent/ui";
</script>

<template>
  <!-- .va-grid 本体无高度（lines 是 absolute inset:0），必须给组件一个有高度的容器 -->
  <div class="box">
    <VaGridBackground class="fill" :size="28" :speed="6" direction="diagonal" :fade="60">
      <p class="label">网格背景（缓慢流动）</p>
    </VaGridBackground>
  </div>
</template>

<style scoped>
.box { position: relative; height: 180px; overflow: hidden; border-radius: var(--va-radius-s, 8px); }
/* 占满宿主容器：网格线与 slot 内容都在组件内部渲染 */
.fill { height: 100%; }
.label {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  margin: 0;
  font-size: 13px;
}
</style>
