<script setup lang="ts">
import { useSpotlight } from "@vuagent/ui";

const spot = useSpotlight();
</script>

<template>
  <div
    class="box"
    @pointerenter="spot.onPointerEnter"
    @pointermove="spot.onPointerMove"
    @pointerleave="spot.onPointerLeave"
  >
    移动指针：光斑跟随（rAF 节流写 CSS 变量）
  </div>
</template>

<style scoped>
.box {
  display: grid;
  place-items: center;
  height: 140px;
  border-radius: var(--va-radius-m, 10px);
  border: 1px solid var(--va-edge, rgba(26, 25, 23, 0.12));
  font-size: 12.5px;
  background:
    radial-gradient(140px circle at var(--va-spot-x, 50%) var(--va-spot-y, 50%), rgba(194, 65, 12, 0.22), transparent 70%),
    var(--va-card, #fff);
}
</style>
