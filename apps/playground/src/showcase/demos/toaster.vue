<script setup lang="ts">
import { VaButton, VaToaster, vaToaster } from "@vuagent/ui";

function fire(kind: "info" | "success" | "warning" | "danger") {
  vaToaster.add({ title: `${kind} 通知`, description: "带描述，4.2s 后自动消失", kind });
}
</script>

<template>
  <div class="row">
    <VaButton size="sm" @click="fire('info')">信息</VaButton>
    <VaButton size="sm" variant="secondary" @click="fire('success')">成功</VaButton>
    <VaButton size="sm" variant="secondary" @click="fire('warning')">警告</VaButton>
    <VaButton size="sm" variant="destructive" @click="fire('danger')">危险</VaButton>
  </div>
  <VaToaster />
</template>

<style scoped>
.row { display: flex; flex-wrap: wrap; gap: 10px; }
</style>
