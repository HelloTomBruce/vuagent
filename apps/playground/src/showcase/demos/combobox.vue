<script setup lang="ts">
import { ref } from "vue";
import { VaCombobox } from "@vuagent/ui";

const value = ref("acme");
const options = [
  { value: "acme", label: "Acme Inc.", hint: "企业版" },
  { value: "globex", label: "Globex" },
  { value: "initech", label: "Initech", hint: "试用中" },
];
</script>

<template>
  <div class="col">
    <VaCombobox v-model="value" :options="options" label="选择客户" placeholder="选择或输入…" />
    <VaCombobox :options="options" creatable label="可创建" placeholder="输入新客户名并回车" />
    <p class="hint">当前：{{ value }}</p>
  </div>
</template>

<style scoped>
.col { display: grid; gap: 10px; max-width: 380px; }
.hint { margin: 0; font-size: 12px; color: var(--va-muted, #6f6d66); }
</style>
