<script setup lang="ts">
import { ref } from "vue";
import { VaButton, VaMessageStream } from "@vuagent/ui";
import type { ChatMessage } from "@vuagent/ui";

const messages = ref<ChatMessage[]>([
  { id: "m1", role: "user", content: "把发布冒烟拆成独立工作流。", createdAt: Date.now() - 2000 },
  {
    id: "m2",
    role: "assistant",
    createdAt: Date.now() - 1000,
    blocks: [
      { id: "b1", kind: "thought", content: "先确认 Publish 与 Smoke 的职责边界…" },
      { id: "b2", kind: "text", content: "已拆分：Publish 只负责上传，冒烟交给 Smoke 工作流。" },
    ],
  },
]);

function append() {
  const id = `m${messages.value.length + 1}`;
  messages.value.push({
    id,
    role: "assistant",
    createdAt: Date.now(),
    blocks: [{ id: `${id}-b`, kind: "text", content: `追加第 ${messages.value.length} 段正文（钉底态下自动跟随）。` }],
  });
}
</script>

<template>
  <div class="wrap">
    <VaMessageStream :messages="messages" :max-height="260" class="demo-stream" />
    <div><VaButton size="sm" @click="append">追加一段回复</VaButton></div>
  </div>
</template>

<style scoped>
.wrap { display: grid; gap: 10px; }
.demo-stream { border: 1px solid var(--va-edge, rgba(26, 25, 23, 0.12)); border-radius: var(--va-radius-s, 8px); }
</style>
