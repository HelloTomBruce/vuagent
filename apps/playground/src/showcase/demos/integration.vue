<script setup lang="ts">
import { VaIntegrationPicker, VaIntegrationSettings } from "@vuagent/ui";

const items = [
  { id: "github", name: "GitHub", description: "仓库、PR 与 Actions", connected: true, icon: "🐙" },
  { id: "slack", name: "Slack", description: "通知与审批" },
  { id: "jira", name: "Jira", description: "问题与迭代" },
];
const fields = [
  { id: "endpoint", label: "端点", placeholder: "https://…", required: true },
  { id: "token", label: "访问令牌", secret: true, required: true },
];
</script>

<template>
  <div class="col">
    <VaIntegrationPicker :items="items" />
    <VaIntegrationSettings name="GitHub" description="填写后由 agent 读取仓库状态" :fields="fields" :values="{ endpoint: 'https://api.github.com' }" />
  </div>
</template>

<style scoped>
.col { display: grid; gap: 16px; max-width: 640px; }
</style>
