<script setup lang="ts">
import { VaScrimEdge } from "@vuagent/ui";
</script>

<template>
  <!--
    scrim 是纯静态渐变（无动画），效果是"盖一层边缘渐隐遮罩"：
    底部黑遮罩 + 文案，让滚动列表的首尾在视觉上渐隐（media 卡片的经典用法）。
  -->
  <div class="box">
    <div class="scroll">
      <p v-for="i in 12" :key="i" class="line">第 {{ i }} 行内容，首尾由 scrim 渐隐。</p>
    </div>
    <VaScrimEdge direction="top" :height="48" />
    <VaScrimEdge direction="bottom" :height="48" />
    <p class="caption">长文案被底部 scrim 渐隐</p>
  </div>
</template>

<style scoped>
.box {
  position: relative;
  max-width: 380px;
  border-radius: var(--va-radius-s, 8px);
  overflow: hidden;
  /* 深底才能看出遮罩渐隐（--va-scrim 是深色遮罩色） */
  background: #1a1917;
  color: #f4f2ec;
}
.scroll { max-height: 160px; overflow-y: auto; padding: 12px 14px 48px; }
.line { margin: 0 0 8px; font-size: 12.5px; }
.caption {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 12px;
  margin: 0;
  text-align: center;
  font-size: 11.5px;
  color: rgba(244, 242, 236, 0.75);
}
</style>
