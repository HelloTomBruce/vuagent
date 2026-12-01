<script setup lang="ts">
import { ref } from "vue";
import { VaStepperForm, type StepperStep } from "@vuagent/ui";

const steps: StepperStep[] = [
  { id: "s1", title: "基本信息", description: "工作区名称与路径" },
  { id: "s2", title: "模型与权限", description: "默认模型与审批策略" },
  { id: "s3", title: "确认", description: "检查后创建" },
];
const step = ref(0);
</script>

<template>
  <VaStepperForm v-model:step="step" :steps="steps">
    <div v-if="step === 0">第 1 步：填写工作区名称与路径。</div>
    <div v-else-if="step === 1">第 2 步：选择默认模型与权限策略。</div>
    <div v-else>第 3 步：确认并创建。</div>
  </VaStepperForm>
</template>
