<script setup lang="ts">
import { VaMemoryPanel, type MemoryItem } from "@vuagent/ui";

const memories: MemoryItem[] = [
  { id: "m1", text: "组件注释用中文，变量名用英文", category: "偏好" },
  { id: "m2", text: "提交信息遵循 Conventional Commits", category: "偏好" },
  { id: "m3", text: "vuagent 使用 pnpm workspaces 管理", category: "项目" },
  { id: "m4", text: "临时：本次发布先不发 next", category: "项目", paused: true },
];
</script>

<template>
  <VaMemoryPanel :memories="memories" />
</template>
