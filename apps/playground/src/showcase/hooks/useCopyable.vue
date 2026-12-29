<script setup lang="ts">
import { VaButton, useCopyable } from "@vuagent/ui";

const code = "pnpm smoke:published --version 0.9.0";
const { copied, copy } = useCopyable(() => code);
</script>

<template>
  <div class="col">
    <code class="code">{{ code }}</code>
    <VaButton size="sm" :variant="copied ? 'primary' : 'secondary'" @click="copy()">
      {{ copied ? "已复制 ✓" : "复制命令" }}
    </VaButton>
  </div>
</template>

<style scoped>
.col { display: grid; gap: 10px; justify-items: start; }
.code { font-size: 12px; background: var(--va-card, #fff); border-radius: var(--va-radius-xs, 4px); padding: 6px 10px; }
</style>
