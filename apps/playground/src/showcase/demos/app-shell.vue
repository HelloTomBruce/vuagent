<script setup lang="ts">
import { ref } from "vue";
import { VaAppShell, type NavItem } from "@vuagent/ui";

const nav: NavItem[] = [
  { id: "sessions", label: "会话", badge: 3 },
  { id: "tasks", label: "任务" },
  { id: "settings", label: "设置" },
];
const active = ref("sessions");
</script>

<template>
  <div class="wrap">
    <VaAppShell brand="Vuagent" :nav="nav" :active="active" collapsible @update:active="active = $event">
      <template #topbar><span>工作台</span></template>
      <p>主内容区：这里放会话列表、任务看板或任意业务页面。</p>
    </VaAppShell>
  </div>
</template>

<style scoped>
.wrap { height: 320px; }
</style>
