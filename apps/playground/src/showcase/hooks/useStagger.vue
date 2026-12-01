<script setup lang="ts">
import { ref } from "vue";
import { VaButton, useStagger } from "@vuagent/ui";

const items = ref<string[]>(["读取配置", "扫描依赖", "运行测试", "生成报告"]);
const { delayStyle } = useStagger();
const seed = ref(0);

function replay() {
  items.value = [...items.value];
  seed.value++;
}
</script>

<template>
  <div class="col">
    <ul :key="seed" class="list">
      <li v-for="(item, i) in items" :key="item" class="va-enter-rise" :style="delayStyle(i)">{{ item }}</li>
    </ul>
    <VaButton size="sm" variant="secondary" @click="replay">重播</VaButton>
  </div>
</template>

<style scoped>
.col { display: grid; gap: 10px; justify-items: start; }
.list { margin: 0; padding-left: 18px; font-size: 13px; }
</style>
