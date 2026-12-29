<script setup lang="ts">
import { VaButton, useShake } from "@vuagent/ui";

const { shake } = useShake();
</script>

<template>
  <div class="col">
    <div ref="box" class="box">校验失败时横向微振</div>
    <VaButton size="sm" variant="destructive" @click="shake()">触发错误反馈</VaButton>
  </div>
</template>

<style scoped>
.col { display: grid; gap: 10px; justify-items: start; }
.box { padding: 12px 16px; border-radius: var(--va-radius-s, 8px); background: var(--va-card, #fff); border: 1px solid var(--va-edge, rgba(26, 25, 23, 0.12)); font-size: 13px; }
</style>
