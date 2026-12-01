<script setup lang="ts">
import { ref } from "vue";
import { VaReactionBar, type ReactionItem } from "@vuagent/ui";

const reactions = ref<ReactionItem[]>([
  { id: "up", emoji: "👍", label: "有帮助", count: 12, active: true },
  { id: "down", emoji: "👎", label: "没帮助", count: 1 },
  { id: "think", emoji: "🤔", label: "再想想", count: 3 },
]);
</script>

<template>
  <VaReactionBar :reactions="reactions" />
</template>
