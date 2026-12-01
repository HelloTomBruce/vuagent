<script setup lang="ts">
import { VaMessageActions, VaMessageText } from "@vuagent/ui";
</script>

<template>
  <div class="col">
    <VaMessageText text="affectUI 的每个组件都是单个自包含文件，样式内嵌、零依赖。" :version="1" />
    <VaMessageActions text="affectUI 的每个组件都是单个自包含文件。" :version="1" :versions="3" />
  </div>
</template>

<style scoped>
.col { display: grid; gap: 12px; }
</style>
