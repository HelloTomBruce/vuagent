<script setup lang="ts">
import { VaSmartRecommendation } from "@vuagent/ui";

const actions = [
  { id: "apply", label: "应用建议", primary: true },
  { id: "later", label: "稍后" },
];
</script>

<template>
  <VaSmartRecommendation
    title="把慢 token 的上下文压缩到 8K 以内"
    description="当前对话历史占 42%，压缩后首 token 延迟预计下降 380ms。"
    impact="延迟 -380ms"
    :actions="actions"
  />
</template>
