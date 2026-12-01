<script setup lang="ts">
import { VaButton, VaDropdown, type DropdownItem } from "@vuagent/ui";

/** useDropdown 是下面组件的逻辑层：锚点定位 / 点外关闭 / Esc 收口 / 键盘导航 */
const items: DropdownItem[] = [
  { id: "rename", label: "重命名", icon: "✏️", shortcut: "F2" },
  { id: "dup", label: "复制", icon: "⧉" },
  { id: "sep", divider: true },
  { id: "delete", label: "删除", icon: "🗑", danger: true },
];
</script>

<template>
  <div class="col">
    <VaDropdown :items="items">
      <template #trigger="{ toggle }">
        <VaButton size="sm" variant="secondary" @click="toggle">操作 ▾</VaButton>
      </template>
    </VaDropdown>
    <p class="meta">useDropdown 暴露的交互：点外关闭、Esc 收口、↑↓ 高亮、子菜单展开。</p>
  </div>
</template>

<style scoped>
.col { display: grid; gap: 10px; justify-items: start; }
.meta { margin: 0; font-size: 12px; color: var(--va-muted, #6f6d66); }
</style>
