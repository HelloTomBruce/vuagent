<script setup lang="ts">
import { VaCapabilityCard } from "@vuagent/ui";
</script>

<template>
  <VaCapabilityCard
    :level="3"
    name="L3 · 协作编排"
    title="计划可编辑、审批可回执"
    description="agent 与用户在同一份计划上协作：编辑发 patch 增量，不唤醒模型。"
    :events="['plan.patch', 'approval.decide']"
    :components="['VaAgentPlan', 'VaApprovalCard']"
  />
</template>
