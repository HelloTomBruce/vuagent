<script setup lang="ts">
import { VaNotificationStack, type NotificationItem } from "@vuagent/ui";

const now = Date.now();
const notifications: NotificationItem[] = [
  { id: "n1", title: "0.9.0 已发布", body: "五包 latest 已更新，等待 Smoke 验证", kind: "success", createdAt: now - 600000, unread: true },
  { id: "n2", title: "冒烟仍在等待", body: "registry validate 阶段，可稍后重跑", kind: "warning", createdAt: now - 3600000, unread: true },
  { id: "n3", title: "构建失败", body: "playground typecheck 报 2 个错误", kind: "danger", createdAt: now - 86400000 },
];
</script>

<template>
  <VaNotificationStack :notifications="notifications" relative-time />
</template>
