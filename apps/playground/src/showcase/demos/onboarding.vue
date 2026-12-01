<script setup lang="ts">
import { ref } from "vue";
import { VaOnboarding } from "@vuagent/ui";

const last = ref("（尚未点击）");
</script>

<template>
  <div class="col">
    <VaOnboarding
      title="欢迎使用 Vuagent"
      subtitle="Agent Ops 界面组件库 + 运行时。先跑一个 demo，再读文档。"
      cta-label="开始"
      secondary-cta-label="看组件展示"
      @cta="last = '主 CTA：开始'"
      @secondary-cta="last = '次 CTA：看组件展示'"
    />
    <p class="meta">最近一次点击：{{ last }}</p>
  </div>
</template>

<style scoped>
.col { display: grid; gap: 10px; }
.meta { margin: 0; font-size: 12px; color: var(--va-muted, #6f6d66); }
</style>
