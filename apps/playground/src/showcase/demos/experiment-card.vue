<script setup lang="ts">
import { VaExperimentCard, type ExperimentVariant } from "@vuagent/ui";

const variants: ExperimentVariant[] = [
  { id: "a", name: "对照组", value: 0.082, format: { style: "percent", maximumFractionDigits: 1 }, delta: 0 },
  { id: "b", name: "逐词浮现", value: 0.094, format: { style: "percent", maximumFractionDigits: 1 }, delta: 14.6, winner: true },
];
</script>

<template>
  <VaExperimentCard title="Hero 标题动效 A/B" status="running" metric="点击率" :variants="variants" :confidence="0.93" :started-at="Date.now() - 86400000" />
</template>
