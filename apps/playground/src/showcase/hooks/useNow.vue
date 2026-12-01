<script setup lang="ts">
import { computed, ref } from "vue";
import { VaButton, useNow } from "@vuagent/ui";

const enabled = ref(true);
const now = useNow(1000, enabled);
const clock = computed(() => new Date(now.value).toLocaleTimeString());
</script>

<template>
  <div class="col">
    <p class="clock">{{ clock }}</p>
    <VaButton size="sm" variant="secondary" @click="enabled = !enabled">
      {{ enabled ? "暂停时钟" : "继续时钟" }}
    </VaButton>
  </div>
</template>

<style scoped>
.col { display: grid; gap: 10px; justify-items: start; }
.clock { margin: 0; font-size: 22px; font-variant-numeric: tabular-nums; font-weight: 700; }
</style>
