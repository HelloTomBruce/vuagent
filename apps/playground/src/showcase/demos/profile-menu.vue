<script setup lang="ts">
import { VaProfileMenu, type ProfileMenuItem } from "@vuagent/ui";

const items: ProfileMenuItem[] = [
  { id: "profile", label: "个人资料" },
  { id: "billing", label: "账单与用量" },
  { id: "logout", label: "退出登录", danger: true },
];
</script>

<template>
  <VaProfileMenu name="张贝" email="zhangbei@example.com" :items="items" :badge="2" />
</template>
