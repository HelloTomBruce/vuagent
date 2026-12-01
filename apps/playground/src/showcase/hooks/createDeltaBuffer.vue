<script setup lang="ts">
import { onBeforeUnmount, ref } from "vue";
import { VaButton, createDeltaBuffer } from "@vuagent/ui";

const text = ref("");
const commits = ref(0);
const buffer = createDeltaBuffer({
  commit: (chunk) => {
    text.value += chunk;
    commits.value++;
  },
});

const tokens = "流式增量按帧合并，避免每个 token 都触发一次重渲染。".split("");
let timer: ReturnType<typeof setInterval> | null = null;

function stream() {
  text.value = "";
  commits.value = 0;
  let i = 0;
  timer = setInterval(() => {
    if (i >= tokens.length) {
      if (timer) clearInterval(timer);
      timer = null;
      buffer.flush();
      return;
    }
    buffer.push(tokens[i++]);
  }, 16);
}

onBeforeUnmount(() => {
  if (timer) clearInterval(timer);
});
</script>

<template>
  <div class="col">
    <p class="out">{{ text || "（点开始，观察文本成块出现）" }}</p>
    <p class="meta">提交次数：{{ commits }}（远小于 token 数）</p>
    <VaButton size="sm" variant="secondary" @click="stream">开始流式</VaButton>
  </div>
</template>

<style scoped>
.col { display: grid; gap: 10px; justify-items: start; }
.out { margin: 0; font-size: 13px; line-height: 1.6; min-height: 44px; }
.meta { margin: 0; font-size: 12px; color: var(--va-muted, #6f6d66); }
</style>
