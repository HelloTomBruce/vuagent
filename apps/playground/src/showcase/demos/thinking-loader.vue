<script setup lang="ts">
import { ref } from "vue";
import { VaButton, VaThinkingLoader } from "@vuagent/ui";

const done = ref(false);
const phases = ["读取文件", "检索上下文", "组织回答", "校验引用"];
</script>

<template>
  <div class="col">
    <VaThinkingLoader :phases="phases" :done="done" />
    <VaButton size="sm" variant="secondary" @click="done = !done">{{ done ? "重新开始" : "标记完成" }}</VaButton>
  </div>
</template>

<style scoped>
.col { display: grid; gap: 12px; justify-items: start; }
</style>
