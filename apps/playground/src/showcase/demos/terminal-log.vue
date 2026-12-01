<script setup lang="ts">
import { VaTerminalLog } from "@vuagent/ui";

const lines = [
  "$ pnpm showcase:check",
  "✓ 展示完整性：86 组件 / 10 分类 / 17 hooks，demo 全覆盖",
  "$ pnpm --filter @vuagent/playground typecheck",
  "$ vue-tsc --noEmit",
  "✓ 0 errors",
];
</script>

<template>
  <VaTerminalLog :lines="lines" title="终端" show-line-numbers :max-height="200" />
</template>
