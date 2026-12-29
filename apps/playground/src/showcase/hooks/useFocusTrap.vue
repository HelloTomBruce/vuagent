<script setup lang="ts">
import { ref } from "vue";
import { VaButton, useFocusTrap } from "@vuagent/ui";

const panel = ref<HTMLElement | null>(null);
const active = ref(false);
const trap = useFocusTrap({ container: panel });

async function toggle() {
  if (active.value) {
    trap.deactivate();
    active.value = false;
  } else {
    active.value = true;
    await trap.activate();
  }
}
</script>

<template>
  <div class="col">
    <div ref="panel" class="panel" :class="{ 'panel--on': active }" tabindex="-1">
      <p>Tab / Shift+Tab 只在这个面板内循环</p>
      <input placeholder="输入框 1" />
      <input placeholder="输入框 2" />
      <VaButton size="sm" variant="secondary">按钮</VaButton>
    </div>
    <VaButton size="sm" @click="toggle">{{ active ? "解除焦点陷阱" : "启用焦点陷阱" }}</VaButton>
  </div>
</template>

<style scoped>
.col { display: grid; gap: 10px; justify-items: start; }
.panel { display: grid; gap: 8px; padding: 14px; border-radius: var(--va-radius-m, 10px); border: 1px dashed var(--va-edge, rgba(26, 25, 23, 0.12)); background: var(--va-card, #fff); font-size: 12.5px; }
.panel--on { border-color: var(--va-accent, #c2410c); border-style: solid; }
.panel p { margin: 0; }
</style>
