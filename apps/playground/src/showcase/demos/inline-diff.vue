<script setup lang="ts">
import { VaInlineDiff } from "@vuagent/ui";

const original = "Hero 副标题：为 AI 产品而生的组件库。";
const revised = "Hero 副标题：为 AI 产品而生的 Agent Ops 组件库，零依赖、可拷贝。";
</script>

<template>
  <VaInlineDiff title="Hero 副标题" :original="original" :revised="revised" />
</template>
