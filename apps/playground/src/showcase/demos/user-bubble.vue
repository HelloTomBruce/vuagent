<script setup lang="ts">
import { VaUserBubble } from "@vuagent/ui";

const attachments = [
  { kind: "image" as const, name: "screenshot.png", size: 90210 },
  { kind: "file" as const, name: "logs.txt", size: 2048 },
];
</script>

<template>
  <div class="col">
    <VaUserBubble content="把发布冒烟拆成独立工作流，顺便补上组件展示的分类。" time="10:32" />
    <VaUserBubble content="这两个附件是报错现场。" :attachments="attachments" />
  </div>
</template>

<style scoped>
.col { display: grid; gap: 12px; justify-items: end; }
</style>
