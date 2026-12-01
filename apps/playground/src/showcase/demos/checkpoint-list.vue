<script setup lang="ts">
import { VaCheckpointList, type Checkpoint } from "@vuagent/ui";

const now = Date.now();
const checkpoints: Checkpoint[] = [
  { id: "c1", label: "拆分 Smoke 工作流", createdAt: now - 3600000, summary: "新增 smoke.yml + smoke-published.mjs", files: 10, additions: 484, deletions: 168, current: true },
  { id: "c2", label: "修复 tag 推送", createdAt: now - 86400000, summary: "只推包级 tag", files: 1, additions: 5, deletions: 1 },
  { id: "c3", label: "初始提交", createdAt: now - 604800000, summary: "monorepo 骨架", files: 42, additions: 5210, deletions: 0 },
];
</script>

<template>
  <VaCheckpointList :checkpoints="checkpoints" />
</template>
