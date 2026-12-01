<script setup lang="ts">
import { VaAgentChat, type ChatThreadMessage } from "@vuagent/ui";

const now = Date.now();
const messages: ChatThreadMessage[] = [
  { id: "m1", role: "user", text: "把发布冒烟拆成独立工作流", createdAt: now - 60000 },
  { id: "m2", role: "agent", text: "已拆分：Publish 只对上传负责，冒烟由 Smoke 工作流验证。", createdAt: now - 30000, tools: ["read_file", "edit_file"] },
];
</script>

<template>
  <VaAgentChat :messages="messages" title="重构发布冒烟" :max-height="320" composerless />
</template>
