<script setup lang="ts">
import { ref } from "vue";
import { VaConversationHeader, type HeaderView } from "@vuagent/ui";

const active = ref("chat");
const views: HeaderView[] = [
  { id: "chat", label: "对话" },
  { id: "trajectory", label: "轨迹" },
  { id: "artifacts", label: "产物" },
];
</script>

<template>
  <VaConversationHeader
    title="重构发布冒烟链路"
    running
    elapsed-label="12:04"
    :views="views"
    :active-view="active"
    @update:active-view="active = $event"
  />
</template>
