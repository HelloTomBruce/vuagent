<script setup lang="ts">
import { ref } from "vue";
import { VaTextarea } from "@vuagent/ui";

const text = ref("");
</script>

<template>
  <div class="col">
    <VaTextarea v-model="text" :rows="3" placeholder="多行文本（可拖拽调高）" />
    <VaTextarea model-value="只读态" readonly :rows="2" />
  </div>
</template>

<style scoped>
.col { display: flex; flex-direction: column; gap: 10px; }
</style>
