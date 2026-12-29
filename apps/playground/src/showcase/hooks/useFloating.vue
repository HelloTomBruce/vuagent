<script setup lang="ts">
import { ref } from "vue";
import { VaButton, useFloating } from "@vuagent/ui";

const anchorEl = ref<HTMLElement | null>(null);
const floatingEl = ref<HTMLElement | null>(null);
const open = ref(false);
const placement = ref<"bottom-start" | "bottom-end">("bottom-start");
const offset = ref(8);
const matchAnchorWidth = ref(false);

const { floatingStyle, actualPlacement } = useFloating({
  anchor: anchorEl,
  floating: floatingEl,
  open,
  placement,
  offset,
  matchAnchorWidth,
  closeOnOutsideClick: ref(false),
  closeOnEscape: ref(false),
  onRequestClose: () => (open.value = false),
});
</script>

<template>
  <div class="wrap">
    <button ref="anchorEl" type="button" class="anchor" @click="open = !open">锚点（点击开合）</button>
    <div v-if="open" ref="floatingEl" class="floating" :style="floatingStyle">
      浮层 · 实际方位 {{ actualPlacement }}
    </div>
  </div>
  <VaButton size="sm" variant="secondary" class="btn" @click="placement = placement === 'bottom-start' ? 'bottom-end' : 'bottom-start'">
    切换方位
  </VaButton>
</template>

<style scoped>
.wrap { position: relative; min-height: 120px; }
.anchor { padding: 8px 12px; border-radius: var(--va-radius-s, 8px); border: 1px solid var(--va-edge, rgba(26, 25, 23, 0.12)); background: var(--va-card, #fff); font: inherit; font-size: 12.5px; cursor: pointer; }
.floating { position: absolute; padding: 8px 12px; border-radius: var(--va-radius-s, 8px); background: var(--va-card, #fff); border: 1px solid var(--va-edge, rgba(26, 25, 23, 0.12)); box-shadow: 0 6px 18px rgba(26, 25, 23, 0.1); font-size: 12px; }
.btn { margin-top: 8px; }
</style>
