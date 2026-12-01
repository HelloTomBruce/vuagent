<script setup lang="ts">
import { ref } from "vue";
import { VaOtpInput } from "@vuagent/ui";

const code = ref("");
</script>

<template>
  <div class="col">
    <VaOtpInput v-model="code" :length="6" label="验证码" />
    <p class="hint">输入值：{{ code || "（空）" }}</p>
  </div>
</template>

<style scoped>
.col { display: grid; gap: 10px; justify-items: start; }
.hint { margin: 0; font-size: 12px; color: var(--va-muted, #6f6d66); }
</style>
