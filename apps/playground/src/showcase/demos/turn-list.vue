<script setup lang="ts">
import { VaTurnList, type TurnItem } from "@vuagent/ui";

const turns: TurnItem[] = [
  { id: "t1", role: "user", content: "把发布冒烟拆成独立工作流" },
  {
    id: "t2",
    role: "assistant",
    content: "已拆分：新增 Smoke 工作流，Publish 不再等待 registry 可用性。",
    thought: "根因是 validate 阶段版本不可解析。",
    thoughtDuration: 4200,
    toolCount: 3,
  },
  { id: "t3", role: "user", content: "顺便把组件展示按分类重排" },
];
</script>

<template>
  <VaTurnList :turns="turns" />
</template>
