<script setup lang="ts">
import { VaChangeSummary, type SummaryFile } from "@vuagent/ui";

const files: SummaryFile[] = [
  { path: "apps/playground/src/router.ts", status: "modified", additions: 14, deletions: 6 },
  { path: "apps/playground/src/showcase/ComponentCard.vue", status: "added", additions: 120, deletions: 0 },
  { path: "meta/hooks.mjs", status: "added", additions: 96, deletions: 0 },
  { path: "scripts/check-showcase.mjs", status: "added", additions: 80, deletions: 0 },
];
</script>

<template>
  <VaChangeSummary title="本次改动" :files="files" :tool-calls="12" :duration="184000" :finished-at="Date.now()" />
</template>
