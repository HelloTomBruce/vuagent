<script setup lang="ts">
import { VaTiltCard } from "@vuagent/ui";
</script>

<template>
  <!--
    倾斜由 mousemove 驱动（合成事件已验证 transform 生效）；
    高光需显式传 glare（Boolean prop 缺省是 false，Vue 会把缺省强转）——
    这是 docs 站的用法口径（glare :glare-opacity="0.22" zoom）。
  -->
  <div class="row">
    <VaTiltCard class="card" glare :glare-opacity="0.22" zoom>倾斜 + 高光 + 微放大</VaTiltCard>
    <VaTiltCard class="card card--dark" glare :glare-opacity="0.25" :max-tilt="14">深色卡 · 更大倾角</VaTiltCard>
    <VaTiltCard class="card" :glare="false" :zoom="false">纯倾斜（无光斑）</VaTiltCard>
  </div>
</template>

<style scoped>
.row { display: flex; gap: 14px; flex-wrap: wrap; }
.card {
  width: 190px;
  height: 120px;
  display: grid;
  place-items: center;
  border-radius: var(--va-radius-m, 10px);
  border: 1px solid var(--va-edge, rgba(26, 25, 23, 0.12));
  background: var(--va-card, #fff);
  font-size: 12.5px;
  text-align: center;
  padding: 10px;
  color: var(--va-ink, #1a1917);
}
.card--dark { background: #1a1917; color: #f4f2ec; }
</style>
