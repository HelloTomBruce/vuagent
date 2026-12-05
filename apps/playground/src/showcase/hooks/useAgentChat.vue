<script setup lang="ts">
import { ref } from "vue";
import { VaButton, useAgentChat } from "@vuagent/ui";

const chat = useAgentChat();
const messages = chat.messages;
const running = ref(false);

async function play() {
  running.value = true;
  chat.clearMessages();
  await chat.playMockEvents(
    [
      { type: "text_delta", messageId: "m1", delta: "发布成功后版本会进入 " },
      { type: "text_delta", messageId: "m1", delta: "registry 的 validate 阶段，" },
      { type: "text_delta", messageId: "m1", delta: "期间 npm view 与安装都解析不到。" },
      { type: "turn_end", stepCount: 1, durationMs: 420 },
    ],
    140,
  );
  running.value = false;
}
</script>

<template>
  <div class="col">
    <div class="log">
      <p v-for="m in messages" :key="m.id" class="line"><strong>{{ m.role }}：</strong>{{ m.content }}</p>
      <p v-if="!messages.length" class="line muted">（尚无消息，点下方回放一段 mock 流）</p>
    </div>
    <VaButton size="sm" :loading="running" @click="play">回放 mock 流式</VaButton>
  </div>
</template>

<style scoped>
.col { display: grid; gap: 10px; justify-items: start; }
.log { font-size: 12.5px; line-height: 1.6; max-height: 140px; overflow-y: auto; }
.line { margin: 0 0 6px; }
.muted { color: var(--va-muted, #6f6d66); }
</style>
