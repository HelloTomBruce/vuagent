<script setup lang="ts">
import { ref } from "vue";
import { VaRadioGroup } from "@vuagent/ui";

const options = [
  { value: "fast", label: "快速模型" },
  { value: "deep", label: "深度模型" },
];
const picked = ref("fast");
</script>

<template>
  <div class="col">
    <VaRadioGroup v-model="picked" :options="options" aria-label="纵向" />
    <VaRadioGroup model-value="a" :options="[{ value: 'a', label: '横向 A' }, { value: 'b', label: '横向 B' }]" direction="horizontal" aria-label="横向" />
  </div>
</template>

<style scoped>
.col { display: flex; flex-direction: column; gap: 10px; }
</style>
