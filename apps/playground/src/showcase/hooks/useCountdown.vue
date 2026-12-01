<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import { VaButton, useCountdown } from "@vuagent/ui";

const total = ref(10);
const paused = ref(false);
const ended = ref(false);
const cd = useCountdown(total, paused, () => (ended.value = true));

// useCountdown 不自动启动（倒计时由调用方决定何时开始），demo 挂载即跑
onMounted(() => cd.start());
onBeforeUnmount(() => cd.stop());

function restart() {
  ended.value = false;
  paused.value = false;
  total.value = 10;
  cd.start();
}
</script>

<template>
  <div class="col">
    <p class="num">{{ ended ? "已归零" : cd.remaining.value.toFixed(1) }}s</p>
    <div class="row">
      <VaButton size="sm" variant="secondary" @click="paused = !paused">{{ paused ? "继续" : "暂停" }}</VaButton>
      <VaButton size="sm" variant="secondary" @click="restart">重置</VaButton>
    </div>
  </div>
</template>

<style scoped>
.col { display: grid; gap: 10px; justify-items: start; }
.row { display: flex; gap: 8px; }
.num { margin: 0; font-size: 22px; font-weight: 700; font-variant-numeric: tabular-nums; }
</style>
