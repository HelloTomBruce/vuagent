<script setup lang="ts">
import { ref } from "vue";
import { VaThoughtBox } from "@vuagent/ui";

const expanded = ref(true);
</script>

<template>
  <VaThoughtBox
    v-model:expanded="expanded"
    :duration="4200"
    :tool-count="3"
    thought="先确认 registry 的 validate 阶段语义，再看 Publish 的等待逻辑是否把上传成功误判成失败；最后决定把验证拆成独立工作流。"
  />
</template>
