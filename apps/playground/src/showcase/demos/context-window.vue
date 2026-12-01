<script setup lang="ts">
import { VaContextWindow, type ContextPart } from "@vuagent/ui";

const parts: ContextPart[] = [
  { id: "c1", label: "系统提示", tokens: 1200, kind: "system" },
  { id: "c2", label: "publish.yml", tokens: 2400, kind: "file" },
  { id: "c3", label: "smoke.yml", tokens: 900, kind: "file" },
  { id: "c4", label: "对话历史", tokens: 6800, kind: "history" },
  { id: "c5", label: "工具结果", tokens: 2100, kind: "tools" },
];
</script>

<template>
  <VaContextWindow :parts="parts" :capacity="32000" removable />
</template>
