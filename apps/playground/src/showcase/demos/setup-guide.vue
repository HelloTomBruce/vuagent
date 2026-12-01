<script setup lang="ts">
import { VaSetupGuide, type SetupStep } from "@vuagent/ui";

const steps: SetupStep[] = [
  { id: "s1", title: "连接仓库", description: "已检测到 pnpm workspace", status: "done" },
  { id: "s2", title: "安装依赖", description: "pnpm install --frozen-lockfile", status: "done" },
  { id: "s3", title: "配置模型", description: "填入供应商端点与凭证", actionLabel: "去配置" },
  { id: "s4", title: "可选：接入 CI", description: "跳过不影响本地使用", optional: true, status: "skipped" },
];
</script>

<template>
  <VaSetupGuide title="环境初始化" :steps="steps" finish-label="开始使用" />
</template>
