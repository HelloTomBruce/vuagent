<script setup lang="ts">
import { VaButton, VaDropdown, type DropdownItem } from "@vuagent/ui";

const items: DropdownItem[] = [
  { id: "rename", label: "重命名", icon: "✏️", shortcut: "F2" },
  { id: "duplicate", label: "复制", icon: "⧉", shortcut: "⌘D" },
  { id: "sep", divider: true },
  { id: "delete", label: "删除", icon: "🗑", danger: true },
];
</script>

<template>
  <VaDropdown :items="items">
    <template #trigger="{ toggle }">
      <VaButton size="sm" variant="secondary" @click="toggle">操作 ▾</VaButton>
    </template>
  </VaDropdown>
</template>
