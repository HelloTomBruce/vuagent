<script setup lang="ts">
import { ref } from "vue";
import { VaButton, VaConfirmHost, useConfirm } from "@vuagent/ui";

const confirm = useConfirm();
const last = ref("（尚未确认）");

async function ask() {
  const ok = await confirm({ title: "删除会话？", description: "该操作不可撤销。", tone: "danger", confirmText: "删除" });
  last.value = ok ? "已确认删除" : "已取消";
}
</script>

<template>
  <div class="col">
    <VaButton variant="destructive" size="sm" @click="ask">删除会话</VaButton>
    <p class="hint">{{ last }}</p>
  </div>
  <VaConfirmHost />
</template>

<style scoped>
.col { display: grid; gap: 10px; justify-items: start; }
.hint { margin: 0; font-size: 12px; color: var(--va-muted, #6f6d66); }
</style>
