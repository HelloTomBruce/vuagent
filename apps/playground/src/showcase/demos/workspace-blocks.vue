<script setup lang="ts">
import { VaAIWorkspace, VaPricingPlans, type PricingTier, type WorkspaceFile } from "@vuagent/ui";

const tiers: PricingTier[] = [
  { id: "free", name: "Free", price: "¥0", features: ["本地使用", "5 个会话"] },
  { id: "pro", name: "Pro", price: "¥99 / 月", features: ["无限会话", "团队协作"], recommended: true },
];
const files: WorkspaceFile[] = [
  { id: "f1", name: "publish.yml", status: "modified" },
  { id: "f2", name: "smoke.yml", status: "added" },
];
</script>

<template>
  <div class="col">
    <VaPricingPlans :tiers="tiers" title="选择套餐" />
    <VaAIWorkspace :files="files" files-label="改动文件" preview-label="预览" />
  </div>
</template>

<style scoped>
.col { display: grid; gap: 16px; }
</style>
