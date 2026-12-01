<script setup lang="ts">
import { VaTrajectory, type TrajEvent } from "@vuagent/ui";

const now = Date.now();
const events: TrajEvent[] = [
  { id: "e1", at: now - 12000, endAt: now - 12000, lane: "input", role: "user", title: "用户输入", detail: "把发布冒烟拆成独立工作流", turn: 1 },
  { id: "e2", at: now - 11800, endAt: now - 11000, lane: "model", role: "assistant", title: "规划", detail: "先定位 validate 阶段语义", turn: 1 },
  { id: "e3", at: now - 11000, endAt: now - 9000, lane: "tool", role: "tool", title: "read_file", detail: "publish.yml", result: "243 行", turn: 1 },
  { id: "e4", at: now - 9000, endAt: now - 7000, lane: "tool", role: "tool", title: "web_search", detail: "npm validate 阶段", result: "3 条结果", turn: 1 },
  { id: "e5", at: now - 7000, endAt: now - 1000, lane: "model", role: "assistant", title: "输出结论", turn: 1 },
];
</script>

<template>
  <VaTrajectory :events="events" :ledger-max-height="240" />
</template>
