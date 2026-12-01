<script setup lang="ts">
import { ref } from "vue";
import { VaAgentTeam, VaModelWheel, VaVoiceOrb } from "@vuagent/ui";

const state = ref<"idle" | "listening" | "speaking">("listening");
const agents = [
  { id: "a1", name: "docs-agent" },
  { id: "a2", name: "ui-agent" },
  { id: "a3", name: "release-agent" },
];
const models = [
  { id: "m1", name: "Claude Sonnet" },
  { id: "m2", name: "GPT-4o-mini" },
  { id: "m3", name: "Qwen-Max" },
];
</script>

<template>
  <div class="row">
    <div class="cell"><VaVoiceOrb :state="state" :size="96" /><span>VaVoiceOrb</span></div>
    <div class="cell"><VaAgentTeam :agents="agents" :size="96" /><span>VaAgentTeam</span></div>
    <div class="cell"><VaModelWheel :models="models" :size="96" spinning /><span>VaModelWheel</span></div>
  </div>
</template>

<style scoped>
.row { display: flex; gap: 24px; flex-wrap: wrap; }
.cell { display: grid; gap: 8px; justify-items: center; font-size: 11.5px; color: var(--va-muted, #6f6d66); }
</style>
