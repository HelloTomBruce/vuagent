<script setup lang="ts">
import { VaButton, VaToaster, useToaster } from "@vuagent/ui";

const toaster = useToaster();
</script>

<template>
  <div class="col">
    <VaButton size="sm" @click="toaster.add({ title: '来自 useToaster()', description: '与 vaToaster 同一单例', kind: 'info' })">
      发一条通知
    </VaButton>
    <p class="meta">当前队列：{{ toaster.state.toasts.length }} 条</p>
  </div>
  <VaToaster />
</template>

<style scoped>
.col { display: grid; gap: 10px; justify-items: start; }
.meta { margin: 0; font-size: 12px; color: var(--va-muted, #6f6d66); }
</style>
