<script setup lang="ts">
import { ref } from "vue";
import { VaAgentPlan, type PlanStep } from "@vuagent/ui";

const steps = ref<PlanStep[]>([
  { id: "p1", title: "扫描依赖与漏洞", status: "done", duration: 820 },
  { id: "p2", title: "升级核心依赖版本", status: "running", startedAt: Date.now() - 3400 },
  { id: "p3", title: "运行全量测试", status: "pending" },
  { id: "p4", title: "生成变更日志", status: "pending" },
]);
</script>

<template>
  <VaAgentPlan :steps="steps" editable @update:steps="steps = $event" />
</template>
