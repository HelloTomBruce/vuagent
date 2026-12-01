<script setup lang="ts">
import { ref } from "vue";
import { VaSelect, type SelectOption } from "@vuagent/ui";

/**
 * useSelect 是下面这个组件的逻辑层（键盘导航 / 类型唤醒 / 受控展开）。
 * 它需要组件的 props 与 trigger/search ref，脱离组件没有独立形态；
 * 这里展示它的真实效果载体——组件行为本身就是这个 composable 的输出。
 */
const options: SelectOption[] = [
  { value: "fast", label: "快速模型", description: "低延迟" },
  { value: "deep", label: "深度模型", description: "高质量推理" },
  { value: "vision", label: "视觉模型", description: "支持图片" },
];
const value = ref("fast");
</script>

<template>
  <div class="col">
    <VaSelect v-model="value" :options="options" searchable placeholder="试试键盘 ↑ ↓ Enter 与输入筛选" />
    <p class="meta">useSelect 暴露的交互：输入筛选、↑↓ 高亮、Enter 选择、Esc 收起、点外关闭。</p>
  </div>
</template>

<style scoped>
.col { display: grid; gap: 10px; max-width: 380px; }
.meta { margin: 0; font-size: 12px; color: var(--va-muted, #6f6d66); }
</style>
