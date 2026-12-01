<script setup lang="ts">
import { VaFileTree, type FileNode } from "@vuagent/ui";

const tree: FileNode[] = [
  {
    path: "apps/playground/src",
    type: "dir",
    children: [
      { path: "showcase", type: "dir", children: [{ path: "demos", type: "dir", status: "added" }, { path: "registry.ts", status: "added" }] },
      { path: "App.vue", status: "modified" },
      { path: "router.ts", status: "modified" },
    ],
  },
  { path: "meta/hooks.mjs", status: "added" },
  { path: "scripts/check-showcase.mjs", status: "added" },
];
</script>

<template>
  <VaFileTree :tree="tree" :default-expand-depth="2" title="改动文件" />
</template>
