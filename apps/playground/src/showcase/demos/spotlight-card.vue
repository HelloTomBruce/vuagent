<script setup lang="ts">
import { VaSpotlightCard } from "@vuagent/ui";
</script>

<template>
  <!--
    光斑是 hover 点亮的白色径向光（::after），浅色卡上对比度天然低——
    深色卡 + 加大的光斑半径/透明度（L3 钩子）最能看清跟随效果。
  -->
  <div class="row">
    <VaSpotlightCard class="card card--dark spot-strong">移动指针：光斑跟随</VaSpotlightCard>
    <VaSpotlightCard class="card card--dark">默认光斑强度</VaSpotlightCard>
    <VaSpotlightCard class="card" :glow="false" :spot="false">仅抬升投影（无光斑）</VaSpotlightCard>
  </div>
</template>

<style scoped>
.row { display: flex; gap: 14px; flex-wrap: wrap; }
.card {
  width: 200px;
  height: 120px;
  display: grid;
  place-items: center;
  border-radius: var(--va-radius-m, 10px);
  border: 1px solid var(--va-edge, rgba(26, 25, 23, 0.12));
  background: var(--va-card, #fff);
  font-size: 12.5px;
  padding: 10px;
  text-align: center;
  color: var(--va-ink, #1a1917);
}
.card--dark { background: #14130f; color: #f4f2ec; border-color: rgba(244, 242, 236, 0.14); }
/* L3 钩子：加大光斑（半径 260px、透明度 0.28） */
.spot-strong { --va-spot-size: 260px; --va-spot-color: rgba(255, 236, 210, 0.28); }
</style>
