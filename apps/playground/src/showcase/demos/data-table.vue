<script setup lang="ts">
import { VaDataTable } from "@vuagent/ui";

const columns = [
  { key: "name", label: "包名", type: "text" as const, required: true },
  { key: "version", label: "版本", type: "text" as const },
  { key: "channel", label: "通道", type: "select" as const, options: [{ value: "latest", label: "latest" }, { value: "next", label: "next" }] },
];
const rows = [
  { name: "@vuagent/cli", version: "0.9.0", channel: "latest" },
  { name: "@vuagent/ui", version: "0.9.0", channel: "latest" },
];
</script>

<template>
  <VaDataTable title="发布清单" description="每行一个包，可增删。" :columns="columns" :rows="rows" :min-rows="1" />
</template>
