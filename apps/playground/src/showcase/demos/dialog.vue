<script setup lang="ts">
import { ref } from "vue";
import { VaButton, VaDialog } from "@vuagent/ui";

const open = ref(false);
</script>

<template>
  <VaButton @click="open = true">打开对话框</VaButton>
  <VaDialog v-model:open="open" title="确认发布" description="发布后 5 分钟内可回滚。">
    <p>本次将把 5 个包发布到 npm（latest）。</p>
    <template #footer="{ close }">
      <VaButton variant="secondary" @click="close">取消</VaButton>
      <VaButton @click="close">发布</VaButton>
    </template>
  </VaDialog>
</template>
