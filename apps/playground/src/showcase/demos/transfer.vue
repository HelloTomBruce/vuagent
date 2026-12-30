<script setup lang="ts">
import { ref } from "vue";
import { VaTransfer } from "@vuagent/ui";

const options = [
  { value: "fs_read", label: "fs_read", group: "内置工具" },
  { value: "bash_run", label: "bash_run", group: "内置工具" },
  { value: "web_fetch", label: "web_fetch", group: "内置工具" },
  { value: "mcp__browser__click", label: "browser_click", group: "MCP · browser" },
  { value: "mcp__kb__search", label: "kb_search", group: "MCP · kb" },
];
const selected = ref(["fs_read"]);
</script>

<template>
  <VaTransfer v-model="selected" :options="options" />
</template>
