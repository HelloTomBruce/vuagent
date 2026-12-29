<script setup lang="ts">
import { useSpotlightCard } from "@vuagent/ui";

const { classes, spot } = useSpotlightCard({ glow: true, spot: true, elevation: 2 });
</script>

<template>
  <div
    :class="[classes, 'card']"
    @pointerenter="spot.onPointerEnter"
    @pointermove="spot.onPointerMove"
    @pointerleave="spot.onPointerLeave"
  >
    3D 倾斜 + 光斑（与 VaSpotlightCard 同一实现）
  </div>
</template>

<style scoped>
.card { width: 220px; height: 120px; display: grid; place-items: center; border-radius: var(--va-radius-m, 10px); border: 1px solid var(--va-edge, rgba(26, 25, 23, 0.12)); background: var(--va-card, #fff); font-size: 12.5px; text-align: center; padding: 10px; }
</style>
