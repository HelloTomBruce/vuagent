<script setup lang="ts">
import { VaModelPicker, type ModelItem } from "@vuagent/ui";

const models: ModelItem[] = [
  { id: "haiku", name: "Claude Haiku", tag: "快", provider: "Anthropic" },
  { id: "sonnet", name: "Claude Sonnet", tag: "默认", provider: "Anthropic" },
  { id: "gpt", name: "GPT-4o-mini", provider: "OpenAI" },
];
</script>

<template>
  <VaModelPicker :models="models" />
</template>
