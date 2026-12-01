<script setup lang="ts">
import { VaAgentRun } from "@vuagent/ui";
</script>

<template>
  <VaAgentRun title="重构发布冒烟链路" status="running" :duration="184000">
    <template #plan>
      <ul class="plan">
        <li>✓ 定位 validate 阶段语义</li>
        <li>✓ 拆出 Smoke 工作流</li>
        <li>→ 补齐组件展示 demo</li>
      </ul>
    </template>
    <p>运行日志：已修改 10 个文件，typecheck 通过。</p>
  </VaAgentRun>
</template>

<style scoped>
.plan { margin: 0; padding-left: 18px; font-size: 12.5px; }
</style>
