<script setup lang="ts">
import { VaTaskBoard, type BoardColumn, type BoardTask } from "@vuagent/ui";

const columns: BoardColumn[] = [
  { id: "todo", title: "待办" },
  { id: "doing", title: "进行中" },
  { id: "done", title: "已完成" },
];
const tasks: BoardTask[] = [
  { id: "t1", columnId: "todo", title: "补齐 option-picker demo", assignee: "docs-agent", priority: "high" },
  { id: "t2", columnId: "doing", title: "重排组件展示分类", assignee: "ui-agent", priority: "high", meta: "2h" },
  { id: "t3", columnId: "done", title: "冒烟与发布解耦", assignee: "release-agent", priority: "high" },
];
</script>

<template>
  <div class="wrap">
    <VaTaskBoard :columns="columns" :tasks="tasks" />
  </div>
</template>

<style scoped>
.wrap { height: 280px; }
</style>
