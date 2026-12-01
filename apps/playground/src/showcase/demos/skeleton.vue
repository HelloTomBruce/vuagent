<script setup lang="ts">
import { VaShimmerText, VaSkeleton } from "@vuagent/ui";
</script>

<template>
  <div class="col">
    <VaSkeleton width="60%" />
    <VaSkeleton :height="14" />
    <VaSkeleton :height="14" width="80%" />
    <div class="row">
      <VaSkeleton circle :height="40" />
      <VaSkeleton :height="40" />
    </div>
    <VaShimmerText>正在思考下一步…</VaShimmerText>
  </div>
</template>

<style scoped>
.col { display: grid; gap: 10px; max-width: 420px; }
.row { display: flex; gap: 10px; align-items: center; }
</style>
