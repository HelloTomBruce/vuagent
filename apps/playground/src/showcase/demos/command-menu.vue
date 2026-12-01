<script setup lang="ts">
import { ref } from "vue";
import { VaCommandMenu, type CommandItem } from "@vuagent/ui";

const open = ref(false);
const commands: CommandItem[] = [
  { id: "new", label: "新建会话", group: "会话", hint: "⌘N" },
  { id: "search", label: "搜索历史", group: "会话", hint: "⌘F" },
  { id: "theme", label: "切换主题", group: "外观" },
  { id: "clear", label: "清空历史", group: "危险", danger: true },
];
</script>

<template>
  <VaCommandMenu v-model:open="open" :commands="commands" trigger-label="命令面板（⌘K）" />
</template>
