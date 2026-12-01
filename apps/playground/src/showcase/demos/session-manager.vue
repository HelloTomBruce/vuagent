<script setup lang="ts">
import { ref } from "vue";
import { VaSessionManager, type SessionItem } from "@vuagent/ui";

const now = Date.now();
const sessions: SessionItem[] = [
  { id: "s1", title: "重构发布冒烟链路", createdAt: now - 86400000, updatedAt: now - 3600000, archived: false },
  { id: "s2", title: "组件展示分层", createdAt: now - 172800000, updatedAt: now - 7200000, archived: false },
  { id: "s3", title: "旧：0.7.0 发布", createdAt: now - 604800000, updatedAt: now - 604800000, archived: true },
];
const active = ref("s1");
</script>

<template>
  <VaSessionManager :sessions="sessions" :active-id="active" @select="active = $event" />
</template>
