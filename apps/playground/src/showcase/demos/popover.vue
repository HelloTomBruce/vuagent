<script setup lang="ts">
import { ref } from "vue";
import { VaButton, VaPopover } from "@vuagent/ui";

const open = ref(false);
</script>

<template>
  <VaPopover v-model:open="open" placement="bottom-start">
    <template #trigger="{ toggle }">
      <VaButton size="sm" variant="secondary" @click="toggle">打开浮层</VaButton>
    </template>
    <div class="panel">浮层内容：可放任意组件、表单或筛选器。</div>
  </VaPopover>
</template>

<style scoped>
.panel { padding: 10px 12px; font-size: 12.5px; max-width: 240px; }
</style>
