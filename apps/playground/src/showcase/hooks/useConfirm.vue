<script setup lang="ts">
import { ref } from "vue";
import { VaButton, VaConfirmHost, useConfirm } from "@vuagent/ui";

const confirm = useConfirm();
const result = ref("（尚未调用）");

async function ask() {
  const ok = await confirm({ title: "清空会话历史？", description: "不可撤销。", tone: "danger", confirmText: "清空" });
  result.value = ok ? "确认清空" : "已取消";
}
</script>

<template>
  <div class="col">
    <VaButton size="sm" variant="destructive" @click="ask">调用 useConfirm()</VaButton>
    <p class="meta">{{ result }}</p>
  </div>
  <VaConfirmHost />
</template>

<style scoped>
.col { display: grid; gap: 10px; justify-items: start; }
.meta { margin: 0; font-size: 12px; color: var(--va-muted, #6f6d66); }
</style>
