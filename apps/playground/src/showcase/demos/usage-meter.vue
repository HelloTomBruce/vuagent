<script setup lang="ts">
import { VaUsageMeter } from "@vuagent/ui";
</script>

<template>
  <VaUsageMeter
    :segments="[
      { label: '快 token', used: 6200 },
      { label: '慢 token', used: 3100 },
    ]"
    :limit="20000"
    unit="tokens"
    period="今日 · 明早 8 点重置"
  />
</template>
