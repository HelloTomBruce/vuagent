<script setup lang="ts">
import { ref } from "vue";
import { VaSessionTree, type TreeSession, type TreeWorkspace } from "@vuagent/ui";

const now = Date.now();
const workspaces: TreeWorkspace[] = [
  { id: "w1", name: "vuagent", description: "主仓" },
  { id: "w2", name: "docs", description: "文档站" },
];
const sessions: TreeSession[] = [
  { id: "s1", title: "重构发布冒烟链路", createdAt: now - 3600000, updatedAt: now - 600000, archived: false, workspaceId: "w1", running: true },
  { id: "s2", title: "组件展示分层", createdAt: now - 7200000, updatedAt: now - 3600000, archived: false, workspaceId: "w1", waitingApproval: true },
  { id: "s3", title: "派发特使巡检 CI", createdAt: now - 86400000, updatedAt: now - 7200000, archived: false, workspaceId: "w1", envoyAlive: true },
  { id: "s4", title: "文档导航调整", createdAt: now - 86400000, updatedAt: now - 7200000, archived: false, workspaceId: "w2" },
];
const archived: TreeSession[] = [
  { id: "s9", title: "旧会话", createdAt: now - 604800000, updatedAt: now - 604800000, archived: true, workspaceId: "w1" },
];
const currentWorkspace = ref("w1");
const currentSession = ref("s1");
</script>

<template>
  <div class="wrap">
    <VaSessionTree
      :workspaces="workspaces"
      :sessions="sessions"
      :archived="archived"
      :current-workspace-id="currentWorkspace"
      :current-session-id="currentSession"
      searchable
      collapsible
      @select-session="currentSession = $event"
    />
  </div>
</template>

<style scoped>
.wrap { max-width: 320px; }
</style>
