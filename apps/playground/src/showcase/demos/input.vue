<script setup lang="ts">
import { ref } from "vue";
import { VaInput } from "@vuagent/ui";

const text = ref("");
const withClear = ref("可清除的输入");
</script>

<template>
  <div class="col">
    <VaInput v-model="text" placeholder="单行文本" />
    <VaInput v-model="withClear" clearable placeholder="可清除" />
    <VaInput model-value="只读态" readonly />
    <VaInput model-value="校验失败" invalid />
  </div>
</template>

<style scoped>
.col { display: flex; flex-direction: column; gap: 10px; }
</style>
