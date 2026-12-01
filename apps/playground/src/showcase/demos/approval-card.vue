<script setup lang="ts">
import { ref } from "vue";
import { VaApprovalCard } from "@vuagent/ui";

const status = ref<"pending" | "approved" | "denied">("pending");
const reason = ref("");
</script>

<template>
  <div class="col">
    <VaApprovalCard
      title="agent 想安装新的开发依赖"
      detail="vitest · 用于构建验证"
      risk="high"
      preview="pnpm add -D vitest@^3.2.4"
      :countdown="30"
      :status="status"
      :reason="reason"
      @approve="status = 'approved'"
      @deny="(r) => { status = 'denied'; reason = r === 'timeout' ? '审批超时自动拒绝' : '用户驳回'; }"
    />
    <VaApprovalCard title="agent 想读取 ~/.ssh 目录" risk="medium" preview="ls ~/.ssh" :countdown="0" />
  </div>
</template>

<style scoped>
.col { display: grid; gap: 12px; max-width: 620px; }
</style>
