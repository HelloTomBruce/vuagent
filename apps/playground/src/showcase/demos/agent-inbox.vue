<script setup lang="ts">
import { VaAgentInbox, type AgentTask } from "@vuagent/ui";

const now = Date.now();
const tasks: AgentTask[] = [
  { id: "t1", title: "整理 README 的组件导航", agent: "docs-agent", status: "running", startedAt: now - 62000, steps: ["已扫描 14 个组件目录", "生成导航草稿"] },
  { id: "t2", title: "为新组件补齐 Props 文档", agent: "docs-agent", status: "waiting", startedAt: now - 30000 },
  { id: "t3", title: "修复暗色模式对比度", agent: "ui-agent", status: "error", duration: 41000, error: "构建 1/3 失败" },
  { id: "t4", title: "生成变更日志", agent: "release-agent", status: "done", duration: 12000 },
  { id: "t5", title: "清理临时分支", agent: "git-agent", status: "queued" },
];
</script>

<template>
  <VaAgentInbox :tasks="tasks" />
</template>
