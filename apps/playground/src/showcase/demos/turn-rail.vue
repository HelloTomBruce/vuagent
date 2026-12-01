<script setup lang="ts">
import { VaTurnRail, type TurnRailItem } from "@vuagent/ui";

const items: TurnRailItem[] = [
  { id: "r1", label: "拆发布冒烟", role: "user" },
  { id: "r2", label: "已拆分", role: "assistant", status: "done" },
  { id: "r3", label: "组件展示分层", role: "user" },
  { id: "r4", label: "正在重排…", role: "assistant", status: "streaming" },
];
</script>

<template>
  <div class="wrap">
    <VaTurnRail :items="items" :min-items="1" preview />
  </div>
</template>

<style scoped>
.wrap { height: 240px; display: flex; justify-content: flex-end; }
</style>
