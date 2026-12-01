<script setup lang="ts">
import { VaOptionPicker } from "@vuagent/ui";

const options = [
  { id: "fast", label: "快速通道", description: "低延迟，适合草稿与检索", recommended: true },
  { id: "deep", label: "深度通道", description: "高质量推理，耗时更长" },
  { id: "vision", label: "视觉通道", description: "支持图片输入" },
];
</script>

<template>
  <VaOptionPicker title="选择执行通道" description="可多选，后续可在设置里调整。" :options="options" multiple />
</template>
